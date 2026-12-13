import React, {useEffect, useMemo, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Camera,
  CheckCircle2,
  FileText,
  MapPin,
  QrCode,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {QRCodeSVG} from 'qrcode.react';
import {Link, useParams} from 'react-router-dom';
import type {FormAnswerValue} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {Card} from '../../components/ui/FormControls.tsx';
import {LoadingSkeleton, Modal, StatusLabel} from '../../components/ui/Feedback.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_QR_BYTES = 5 * 1024 * 1024; // 5 MB
const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const RECEIPT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

type UploadedAttachmentMeta = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  bucket?: string;
  storagePath?: string;
  previewUrl?: string;
  uploadedAt: string;
  qrDecodedValue?: string;
  verificationStatus: 'pending_verification';
};

type UploadItemState = {
  status: 'idle' | 'uploading' | 'uploaded' | 'error';
  progress: number;
  errorMessage?: string;
  meta?: UploadedAttachmentMeta;
};

type StructuredApiError = {
  title?: string;
  message?: string;
  code?: string;
  requestId?: string;
};

function extractStructuredError(err: unknown, fallbackTitle: string, fallbackMessage: string) {
  const anyErr = err as {
    message?: string;
    code?: string;
    requestId?: string;
    details?: StructuredApiError;
  } | null;

  const details = anyErr?.details;
  return {
    title: details?.title || fallbackTitle,
    message: details?.message || anyErr?.message || fallbackMessage,
    code: details?.code || anyErr?.code,
    requestId: details?.requestId || anyErr?.requestId,
  };
}

function isQrField(field: {id?: string; type?: string; label?: string}): boolean {
  const hay = `${field.id ?? ''} ${field.type ?? ''} ${field.label ?? ''}`.toLowerCase();
  return hay.includes('qr');
}

function isReceiptField(field: {id?: string; type?: string; label?: string}): boolean {
  const hay = `${field.id ?? ''} ${field.type ?? ''} ${field.label ?? ''}`.toLowerCase();
  return hay.includes('receipt') || hay.includes('payment') || hay.includes('proof');
}

function isFileLikeField(field: {id?: string; type?: string; label?: string}): boolean {
  const t = String(field.type ?? '').toLowerCase();
  return (
    t === 'file' ||
    t === 'image' ||
    t === 'upload' ||
    isQrField(field) ||
    isReceiptField(field)
  );
}

async function tryDecodeQrFromFile(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/')) return undefined;
  const BarcodeDetectorCtor = (
    window as unknown as {
      BarcodeDetector?: new (opts?: {formats?: string[]}) => {
        detect: (img: ImageBitmapSource) => Promise<Array<{rawValue?: string}>>;
      };
    }
  ).BarcodeDetector;

  if (!BarcodeDetectorCtor) return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    const detector = new BarcodeDetectorCtor({formats: ['qr_code']});
    const codes = await detector.detect(bitmap);
    bitmap.close();
    const firstVal = codes.find((c) => c.rawValue)?.rawValue;
    return firstVal || undefined;
  } catch {
    return undefined;
  }
}

export const EventDetailsPage: React.FC = () => {
  const {eventId = ''} = useParams();
  const {user} = useAuth();
  const {toast} = useToast();
  const queryClient = useQueryClient();

  const [answers, setAnswers] = useState<Record<string, FormAnswerValue>>({});
  const [uploads, setUploads] = useState<Record<string, UploadItemState>>({});
  const [formError, setFormError] = useState<{
    title: string;
    message: string;
    requestId?: string;
  } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const {data: event, isLoading: eventLoading} = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => apiClient.getEventDetail(eventId),
    enabled: Boolean(eventId),
  });

  const {
    data: form,
    error: formQueryError,
    isLoading: formLoading,
  } = useQuery({
    queryKey: ['event-form', eventId, 'published'],
    queryFn: () => apiClient.getEventForm(eventId, {publishedOnly: true}),
    enabled: Boolean(eventId),
    retry: false,
  });

  const {data: myRegistrations = []} = useQuery({
    queryKey: ['my-registrations', user?.id],
    queryFn: () => apiClient.listMyRegistrations(),
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (!form) return;
    const defaults: Record<string, FormAnswerValue> = {};
    for (const field of form.fields) {
      if (isFileLikeField(field)) {
        defaults[field.id] = '';
      } else if (field.type === 'select' && field.options?.length) {
        defaults[field.id] = field.options[0];
      } else if (field.type === 'checkbox') {
        defaults[field.id] = false;
      } else if (field.type === 'checkboxes') {
        defaults[field.id] = [];
      } else {
        defaults[field.id] = '';
      }
    }
    setAnswers(defaults);
  }, [form]);

  const anyUploading = useMemo(
    () => Object.values(uploads).some((u) => u.status === 'uploading'),
    [uploads],
  );

  const handleFileSelect = async (
    field: {id: string; label: string; type?: string},
    file: File | undefined,
  ) => {
    if (!file) return;
    const qrMode = isQrField(field);
    const allowedMimes = qrMode ? IMAGE_MIME_TYPES : RECEIPT_MIME_TYPES;
    const maxBytes = qrMode ? MAX_QR_BYTES : MAX_RECEIPT_BYTES;

    if (!allowedMimes.has(file.type)) {
      const msg = qrMode
        ? 'Unsupported QR image format. Please select a JPG, PNG, or WebP image.'
        : 'Unsupported file format. Please upload a JPG, PNG, WebP image, or PDF receipt.';
      setUploads((prev) => ({
        ...prev,
        [field.id]: {status: 'error', progress: 0, errorMessage: msg, meta: prev[field.id]?.meta},
      }));
      toast.error('Invalid file type', msg);
      return;
    }

    if (file.size > maxBytes) {
      const msg = `File exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`;
      setUploads((prev) => ({
        ...prev,
        [field.id]: {status: 'error', progress: 0, errorMessage: msg, meta: prev[field.id]?.meta},
      }));
      toast.error('File too large', msg);
      return;
    }

    const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
    setUploads((prev) => {
      if (prev[field.id]?.meta?.previewUrl && prev[field.id]?.meta?.previewUrl !== previewUrl) {
        URL.revokeObjectURL(prev[field.id]!.meta!.previewUrl!);
      }
      return {
        ...prev,
        [field.id]: {status: 'uploading', progress: 35, meta: prev[field.id]?.meta},
      };
    });

    try {
      const qrDecodedValue = qrMode ? await tryDecodeQrFromFile(file) : undefined;

      const uploaded = await apiClient.uploadRegistrationAttachment({
        eventId,
        fieldId: field.id,
        kind: qrMode ? 'qr' : 'receipt',
        file,
      });

      const meta: UploadedAttachmentMeta = {
        fileName: uploaded.fileName || file.name,
        mimeType: uploaded.mimeType || file.type,
        sizeBytes: uploaded.sizeBytes || file.size,
        bucket: uploaded.bucket,
        storagePath: uploaded.storagePath,
        previewUrl,
        uploadedAt: new Date().toISOString(),
        qrDecodedValue,
        verificationStatus: uploaded.verificationStatus || 'pending_verification',
      };

      setUploads((prev) => ({
        ...prev,
        [field.id]: {status: 'uploaded', progress: 100, meta},
      }));

      setAnswers((prev) => ({
        ...prev,
        [field.id]: JSON.stringify({
          fileName: meta.fileName,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          bucket: meta.bucket ?? null,
          storagePath: meta.storagePath ?? null,
          qrDecodedValue: meta.qrDecodedValue ?? null,
          verificationStatus: meta.verificationStatus,
        }),
      }));

      toast.success(
        qrMode ? 'QR image attached' : 'Receipt attached',
        `${meta.fileName} is ready for submission.`,
      );
    } catch (err) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const parsed = extractStructuredError(
        err,
        'Upload failed',
        'Your file could not be uploaded. Please try again.',
      );
      setUploads((prev) => ({
        ...prev,
        [field.id]: {
          status: 'error',
          progress: 0,
          errorMessage: parsed.message,
          meta: prev[field.id]?.meta,
        },
      }));
      toast.error(parsed.title, parsed.message);
    }
  };

  const handleRemoveAttachment = (fieldId: string) => {
    setUploads((prev) => {
      const existing = prev[fieldId]?.meta?.previewUrl;
      if (existing) URL.revokeObjectURL(existing);
      const next = {...prev};
      delete next[fieldId];
      return next;
    });
    setAnswers((prev) => ({...prev, [fieldId]: ''}));
  };

  const registerMutation = useMutation({
    mutationFn: () => apiClient.submitRegistration(eventId, answers),
    onSuccess: async (reg) => {
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['my-registrations']}),
        queryClient.invalidateQueries({queryKey: ['event', eventId]}),
        queryClient.invalidateQueries({queryKey: ['events']}),
        queryClient.invalidateQueries({queryKey: ['notifications']}),
      ]);
      if (reg.status === 'waitlisted') {
        toast.info(
          'Added to FIFO waitlist',
          `You are #${reg.waitlistPosition ?? ''} in queue. If a seat opens, you will be automatically promoted.`,
        );
      } else if (reg.ticketStatus === 'released' && reg.qrToken) {
        toast.success('Registration confirmed', 'Your opaque QR entry pass is ready.');
      } else {
        toast.success(
          'Registration confirmed',
          'Your registration is confirmed. Your ticket will be available once the club releases tickets.',
        );
      }
    },
    onError: (err) => {
      const parsed = extractStructuredError(
        err,
        'Unable to submit registration',
        'Please review your inputs and try again.',
      );
      setFormError({
        title: parsed.title,
        message: parsed.message,
        requestId: parsed.requestId,
      });
      toast.error(parsed.title, parsed.message);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => apiClient.cancelMyRegistration(eventId),
    onSuccess: async () => {
      setConfirmCancel(false);
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['my-registrations']}),
        queryClient.invalidateQueries({queryKey: ['event', eventId]}),
        queryClient.invalidateQueries({queryKey: ['events']}),
        queryClient.invalidateQueries({queryKey: ['notifications']}),
      ]);
      toast.info('Registration cancelled', 'Your spot has been released.');
    },
    onError: (err) => {
      const parsed = extractStructuredError(
        err,
        'Cancellation failed',
        'Unable to cancel registration right now.',
      );
      toast.error(parsed.title, parsed.message);
    },
  });

  if (eventLoading) return <LoadingSkeleton rows={4} />;
  if (!event) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm font-medium text-slate-800">Event not found.</p>
        <Link to="/app/student/events" className="mt-3 inline-block text-xs font-medium text-blue-600">
          Back to Events
        </Link>
      </Card>
    );
  }

  const existingRegistration = myRegistrations.find(
    (r) => r.eventId === event.id && r.status !== 'cancelled',
  );

  const nowMs = Date.now();
  const opensAtMs = event.registrationOpensAt ? new Date(event.registrationOpensAt).getTime() : null;
  const deadlineMs = new Date(event.registrationDeadline).getTime();
  const statusAcceptsRegistration =
    event.status === 'published' || event.status === 'registration_open';
  const beforeWindow = Boolean(opensAtMs && nowMs < opensAtMs);
  const pastDeadline = nowMs > deadlineMs;
  const isFull = event.registeredCount >= event.capacity;

  const eligibility = event.eligibilityRules;
  const hasEligibility = Boolean(
    eligibility &&
      (eligibility.allowedDomains?.length ||
        eligibility.allowedDepartments?.length ||
        eligibility.allowedYears?.length ||
        eligibility.notes),
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (anyUploading) {
      setFormError({
        title: 'Uploads still in progress',
        message: 'Please wait for your attachment upload to finish before submitting.',
      });
      return;
    }

    if (form?.fields) {
      for (const field of form.fields) {
        if (!field.required) continue;
        const val = answers[field.id];
        const isEmpty =
          val === undefined ||
          val === null ||
          (typeof val === 'string' && val.trim() === '') ||
          (Array.isArray(val) && val.length === 0);
        if (isEmpty) {
          setFormError({
            title: 'Missing required information',
            message: `Please complete "${field.label}" before submitting your registration.`,
          });
          return;
        }
      }
    }

    registerMutation.mutate();
  };

  const toggleMultiCheckbox = (fieldId: string, option: string) => {
    setAnswers((prev) => {
      const current = Array.isArray(prev[fieldId]) ? (prev[fieldId] as string[]) : [];
      const exists = current.includes(option);
      return {
        ...prev,
        [fieldId]: exists ? current.filter((item) => item !== option) : [...current, option],
      };
    });
  };

  return (
    <div className="space-y-6">
      <Link
        to="/app/student/events"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Events
      </Link>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="p-6 sm:p-8 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <Link
              to={`/app/student/clubs/${event.clubId}`}
              className="text-xs font-semibold text-violet-700 hover:underline"
            >
              {event.clubName}
            </Link>
            <StatusLabel status={event.status} />
          </div>

          <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">{event.title}</h1>
          <p className="mt-1 text-xs text-slate-500">
            {event.category} ·{' '}
            {event.isPaid ? `Registration Fee: INR ${event.feeAmount}` : 'Free Entry'}
          </p>

          <div className="mt-6 grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2 text-xs text-slate-700">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
              <span>
                {new Date(event.startTime).toLocaleDateString()} ·{' '}
                {new Date(event.startTime).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-slate-500 shrink-0" />
              <span>{event.venue}</span>
            </div>
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-slate-500 shrink-0" />
              <span className="font-mono tabular-nums">
                {event.registeredCount} / {event.capacity} seats filled
                {event.waitlistedCount ? ` · ${event.waitlistedCount} waitlisted` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
              <span>
                Closes {new Date(event.registrationDeadline).toLocaleDateString()}
              </span>
            </div>
          </div>

          {hasEligibility && eligibility && (
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-700">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-violet-700" />
                Eligibility Requirements
              </div>
              <ul className="mt-2 space-y-1 text-slate-600">
                {eligibility.allowedDomains?.length ? (
                  <li>Allowed Email Domains: {eligibility.allowedDomains.join(', ')}</li>
                ) : null}
                {eligibility.allowedDepartments?.length ? (
                  <li>Allowed Departments: {eligibility.allowedDepartments.join(', ')}</li>
                ) : null}
                {eligibility.allowedYears?.length ? (
                  <li>Allowed Years: {eligibility.allowedYears.join(', ')}</li>
                ) : null}
                {eligibility.notes ? <li>{eligibility.notes}</li> : null}
              </ul>
            </div>
          )}

          <div className="mt-6">
            <h2 className="font-display text-sm font-semibold text-slate-900">Event Description</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">{event.description}</p>
          </div>
        </Card>

        <Card className="p-6 sm:p-8 lg:col-span-5">
          {existingRegistration ? (() => {
            const isAttended =
              existingRegistration.status === 'attended' ||
              Boolean(existingRegistration.qrUsedAt);
            const isReleased = existingRegistration.ticketStatus === 'released';
            const isRevoked = existingRegistration.ticketStatus === 'revoked';
            const isWaitlisted = existingRegistration.status === 'waitlisted';

            const headingText = isAttended
              ? 'Already Attended'
              : isWaitlisted
                ? 'You are on the Waitlist'
                : isReleased
                  ? 'Ticket Released'
                  : 'You are registered';

            const descriptionText = isAttended
              ? `You have already attended ${event.title}${
                  existingRegistration.qrUsedAt
                    ? ` (checked in ${new Date(existingRegistration.qrUsedAt).toLocaleString()})`
                    : ''
                }.`
              : isWaitlisted
                ? `Waitlist Queue Position #${existingRegistration.waitlistPosition ?? '—'}. You will be automatically promoted if a confirmed seat opens.`
                : isReleased && existingRegistration.qrToken
                  ? `Present this single-use opaque QR pass at ${event.venue}. No personal PII is encoded inside the token.`
                  : isReleased
                    ? `Your ticket has been released for ${event.venue}. Present your ticket code or pass at check-in.`
                    : isRevoked
                      ? 'Your event ticket has been revoked by club organizers.'
                      : 'Your registration is confirmed. Your QR pass will appear here once club organizers release tickets.';

            return (
              <div className="text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="mt-3 font-display text-lg font-semibold text-slate-900">
                  {headingText}
                </h2>
                <p className="mt-1 text-xs text-slate-600">{descriptionText}</p>

                {isAttended ? (
                  <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 text-xs text-emerald-900">
                    <p className="font-semibold">Already Attended</p>
                    <p className="mt-1 text-emerald-800">
                      Checked in
                      {existingRegistration.qrUsedAt
                        ? ` on ${new Date(existingRegistration.qrUsedAt).toLocaleString()}`
                        : ''}
                      {existingRegistration.ticketCode
                        ? ` · Ticket ${existingRegistration.ticketCode}`
                        : ''}
                      .
                    </p>
                  </div>
                ) : isReleased && existingRegistration.qrToken ? (
                  <>
                    <div className="mt-5 inline-flex rounded-xl border border-slate-200 bg-white p-4">
                      <QRCodeSVG value={existingRegistration.qrToken} size={160} level="M" />
                    </div>
                    {existingRegistration.ticketCode && (
                      <p className="mt-3 font-mono text-xs font-semibold text-slate-600">
                        Ticket Code: {existingRegistration.ticketCode}
                      </p>
                    )}
                    <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
                      {existingRegistration.qrToken}
                    </p>
                  </>
                ) : isReleased ? (
                  <div className="mt-5 rounded-xl border border-indigo-200 bg-indigo-50/80 p-4 text-xs text-indigo-900">
                    <p className="font-semibold">Ticket Released</p>
                    {existingRegistration.ticketCode && (
                      <p className="mt-1 font-mono text-xs font-semibold text-indigo-800">
                        Ticket Code: {existingRegistration.ticketCode}
                      </p>
                    )}
                    <p className="mt-1 text-indigo-800">
                      Your ticket is released and ready for check-in at {event.venue}.
                    </p>
                  </div>
                ) : isRevoked ? (
                  <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
                    Ticket Revoked — contact {event.clubName} organizers if you believe this is an error.
                  </div>
                ) : !isWaitlisted ? (
                  <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    <p className="font-semibold">Ticket Pending Release</p>
                    <p className="mt-1 text-amber-800">
                      No QR pass has been issued yet. Check back or watch notifications once tickets are released.
                    </p>
                  </div>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <span>Registration:</span>
                    <StatusLabel status={existingRegistration.status} />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <span>Ticket:</span>
                    <StatusLabel status={existingRegistration.ticketStatus || 'not_released'} />
                  </div>
                  {isAttended ? (
                    <span className="text-xs font-medium text-emerald-700">
                      Already Attended
                      {existingRegistration.qrUsedAt
                        ? ` · ${new Date(existingRegistration.qrUsedAt).toLocaleString()}`
                        : ''}
                    </span>
                  ) : isReleased && existingRegistration.status === 'confirmed' ? (
                    <span className="text-xs text-slate-500">Awaiting gate scan</span>
                  ) : null}
                </div>

                {!isAttended &&
                  (existingRegistration.status === 'confirmed' ||
                    existingRegistration.status === 'waitlisted') && (
                    <div className="mt-6 border-t border-slate-100 pt-4">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setConfirmCancel(true)}
                      >
                        Cancel Registration
                      </Button>
                    </div>
                  )}
              </div>
            );
          })() : !statusAcceptsRegistration || beforeWindow || pastDeadline ? (
            <div className="py-8 text-center">
              <QrCode className="mx-auto h-8 w-8 text-slate-400" />
              <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
                {beforeWindow ? 'Registration Not Yet Open' : 'Registration Closed'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {beforeWindow && event.registrationOpensAt
                  ? `Registration opens on ${new Date(event.registrationOpensAt).toLocaleString()}.`
                  : pastDeadline
                    ? `The registration deadline (${new Date(event.registrationDeadline).toLocaleString()}) has passed.`
                    : `This event is currently in ${event.status.replace(/_/g, ' ')} state.`}
              </p>
            </div>
          ) : formLoading ? (
            <LoadingSkeleton rows={3} />
          ) : formQueryError || !form ? (
            <div role="alert" className="py-8 text-center">
              <AlertCircle className="mx-auto h-8 w-8 text-amber-600" />
              <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
                Registration Form Not Published Yet
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                {formQueryError instanceof Error
                  ? formQueryError.message
                  : 'Club organizers have not published the registration form for this event yet.'}
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  {form?.title || 'Register for Event'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Registration Form v{form?.publishedVersion || form?.version || 1} · {event.clubName}
                </p>
                {form?.description && (
                  <p className="mt-1.5 text-xs text-slate-600">{form.description}</p>
                )}
              </div>

              {isFull && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    All {event.capacity} confirmed seats are filled. Submitting this form joins the
                    automatic FIFO waitlist.
                  </span>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                >
                  <p className="font-semibold text-red-900">{formError.title}</p>
                  <p className="mt-0.5">{formError.message}</p>
                  {formError.requestId && (
                    <p className="mt-1 font-mono text-[10px] text-red-600">
                      Reference ID: {formError.requestId}
                    </p>
                  )}
                </div>
              )}

              {form?.fields.map((field) => {
                if (isFileLikeField(field)) {
                  const qrMode = isQrField(field);
                  const up = uploads[field.id];
                  const meta = up?.meta;
                  const acceptAttr = qrMode
                    ? 'image/jpeg,image/png,image/webp'
                    : 'image/jpeg,image/png,image/webp,application/pdf';

                  return (
                    <div key={field.id} className="space-y-2">
                      <label className="block text-xs font-medium text-slate-800">
                        {field.label}
                        {field.required ? ' *' : ''}
                      </label>
                      <p className="text-[11px] text-slate-500">
                        {qrMode
                          ? 'Upload or capture a QR image (JPG, PNG, WebP · max 5 MB). Attaching an image records it for organizer review and does not auto-verify payment.'
                          : 'Upload payment receipt (JPG, PNG, WebP, or PDF · max 5 MB).'}
                      </p>

                      {!meta ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50">
                            <Upload className="h-3.5 w-3.5 text-violet-700" />
                            <span>{qrMode ? 'Choose QR Image' : 'Upload Receipt'}</span>
                            <input
                              type="file"
                              accept={acceptAttr}
                              className="sr-only"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                void handleFileSelect(field, f);
                              }}
                            />
                          </label>

                          {qrMode && (
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50">
                              <Camera className="h-3.5 w-3.5 text-violet-700" />
                              <span>Use Camera</span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                capture="environment"
                                className="sr-only"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  void handleFileSelect(field, f);
                                }}
                              />
                            </label>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {meta.previewUrl ? (
                                <img
                                  src={meta.previewUrl}
                                  alt={meta.fileName}
                                  className="h-12 w-12 rounded-md border border-slate-200 object-cover shrink-0"
                                />
                              ) : (
                                <div className="flex h-10 w-10 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 shrink-0">
                                  <FileText className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-slate-900">
                                  {meta.fileName}
                                </p>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  {(meta.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                                  {up?.status === 'uploading'
                                    ? `Uploading (${up.progress}%)`
                                    : 'Attached (pending review)'}
                                </p>
                                {meta.qrDecodedValue && (
                                  <p className="truncate text-[11px] text-emerald-700">
                                    QR payload detected: {meta.qrDecodedValue}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <label className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100">
                                Replace
                                <input
                                  type="file"
                                  accept={acceptAttr}
                                  capture={qrMode ? 'environment' : undefined}
                                  className="sr-only"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    e.target.value = '';
                                    void handleFileSelect(field, f);
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => handleRemoveAttachment(field.id)}
                                aria-label="Remove attachment"
                                className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-red-50 hover:text-red-700"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {up?.status === 'error' && up.errorMessage && (
                        <p className="text-xs text-red-700">{up.errorMessage}</p>
                      )}
                      {field.description && (
                        <p className="text-[11px] text-slate-500">{field.description}</p>
                      )}
                    </div>
                  );
                }

                return (
                  <div key={field.id} className="space-y-1.5">
                    {field.type === 'checkbox' ? (
                      <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(answers[field.id])}
                          onChange={(e) =>
                            setAnswers((prev) => ({...prev, [field.id]: e.target.checked}))
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-violet-700"
                        />
                        <span>
                          {field.label}
                          {field.required ? ' *' : ''}
                        </span>
                      </label>
                    ) : field.type === 'checkboxes' ? (
                      <fieldset className="space-y-1.5">
                        <legend className="block text-xs font-medium text-slate-800">
                          {field.label}
                          {field.required ? ' *' : ''}
                        </legend>
                        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                          {(field.options || []).map((opt) => {
                            const selectedList = Array.isArray(answers[field.id])
                              ? (answers[field.id] as string[])
                              : [];
                            return (
                              <label
                                key={opt}
                                className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedList.includes(opt)}
                                  onChange={() => toggleMultiCheckbox(field.id, opt)}
                                  className="h-4 w-4 rounded border-slate-300 text-violet-700"
                                />
                                <span>{opt}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ) : field.type === 'radio' ? (
                      <fieldset className="space-y-1.5">
                        <legend className="block text-xs font-medium text-slate-800">
                          {field.label}
                          {field.required ? ' *' : ''}
                        </legend>
                        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                          {(field.options || []).map((opt) => (
                            <label
                              key={opt}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                            >
                              <input
                                type="radio"
                                name={`field-${field.id}`}
                                value={opt}
                                checked={answers[field.id] === opt}
                                onChange={() =>
                                  setAnswers((prev) => ({...prev, [field.id]: opt}))
                                }
                                className="h-4 w-4 border-slate-300 text-violet-700"
                              />
                              <span>{opt}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ) : (
                      <>
                        <label className="block text-xs font-medium text-slate-800">
                          {field.label}
                          {field.required ? ' *' : ''}
                        </label>
                        {field.type === 'select' ? (
                          <select
                            value={String(answers[field.id] || '')}
                            onChange={(e) =>
                              setAnswers((prev) => ({...prev, [field.id]: e.target.value}))
                            }
                            className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                          >
                            {(field.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.type === 'textarea' ? (
                          <textarea
                            rows={3}
                            value={String(answers[field.id] || '')}
                            placeholder={field.placeholder}
                            onChange={(e) =>
                              setAnswers((prev) => ({...prev, [field.id]: e.target.value}))
                            }
                            className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                          />
                        ) : (
                          <input
                            type={
                              field.type === 'number'
                                ? 'number'
                                : field.type === 'email'
                                  ? 'email'
                                  : field.type === 'phone'
                                    ? 'tel'
                                    : field.type === 'url'
                                      ? 'url'
                                      : 'text'
                            }
                            value={String(answers[field.id] ?? '')}
                            placeholder={field.placeholder}
                            onChange={(e) =>
                              setAnswers((prev) => ({...prev, [field.id]: e.target.value}))
                            }
                            className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                          />
                        )}
                      </>
                    )}
                    {field.description && (
                      <p className="text-[11px] text-slate-500">{field.description}</p>
                    )}
                  </div>
                );
              })}

              <Button
                type="submit"
                loading={registerMutation.isPending || anyUploading}
                className="w-full"
              >
                {isFull ? 'Join FIFO Waitlist' : 'Confirm Registration'}
              </Button>
            </form>
          )}
        </Card>
      </div>

      <Modal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel Event Registration"
        subtitle={event.title}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Cancelling releases your seat immediately and automatically promotes the next student in
            the FIFO waitlist.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmCancel(false)}>
              Keep Registration
            </Button>
            <Button
              variant="danger"
              loading={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
            >
              Confirm Cancellation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};