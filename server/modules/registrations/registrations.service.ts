import crypto from 'node:crypto';
import type {
  FormAnswerValue,
  FormField,
  PaginatedResult,
  Registration,
  UserAccount,
} from '../../../shared/types/domain.ts';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {env} from '../../config/env.ts';
import {
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/AppError.ts';
import {escapeCsvCell} from '../../shared/utils/crypto.ts';
import {
  validateFormSubmissionAnswers,
  validateStudentEligibility,
} from '../../shared/validation/formAnswers.ts';

const ATTACHMENT_BUCKET = 'registration-attachments';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

function hasValidMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 4) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'application/pdf') {
    return buf.subarray(0, 4).toString('ascii') === '%PDF';
  }
  return false;
}

export type UploadAttachmentInput = {
  eventId: string;
  userId: string;
  body: unknown;
  rawBody: unknown;
};

export class RegistrationsService {
  constructor(private readonly adapter: DataAdapter) {}

  async uploadRegistrationAttachment(input: UploadAttachmentInput): Promise<{
    bucket: string;
    storagePath: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    kind: 'receipt' | 'qr';
    verificationStatus: 'pending_verification';
  }> {
    const payload = (input.body || {}) as {
      fieldId?: string;
      kind?: 'receipt' | 'qr';
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
    };

    const kind: 'receipt' | 'qr' = payload.kind === 'qr' ? 'qr' : 'receipt';
    const mimeType = String(payload.mimeType || '').toLowerCase().trim();
    const ext = MIME_TO_EXT[mimeType];

    if (!ext || (kind === 'qr' && mimeType === 'application/pdf')) {
      throw new ValidationError(
        kind === 'qr'
          ? 'Unsupported QR image format. Only JPG, PNG, and WebP images are accepted.'
          : 'Unsupported attachment format. Only JPG, PNG, WebP, or PDF files are accepted.',
      );
    }

    if (typeof payload.base64Data !== 'string' || !payload.base64Data.trim()) {
      throw new ValidationError('Missing file content for attachment upload.');
    }

    const cleanedBase64 = payload.base64Data.includes(',')
      ? payload.base64Data.split(',').pop()!
      : payload.base64Data.trim();
    const buffer = Buffer.from(cleanedBase64, 'base64');

    if (buffer.byteLength === 0 || buffer.byteLength > MAX_UPLOAD_BYTES) {
      throw new ValidationError(
        `File size must be between 1 byte and ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      );
    }

    if (!hasValidMagicBytes(buffer, mimeType)) {
      throw new ValidationError(
        'File content does not match the declared file type.',
      );
    }

    const supabaseUrl = (env as {supabaseUrl?: string}).supabaseUrl;
    const serviceKey = (env as {supabaseServiceRoleKey?: string}).supabaseServiceRoleKey;
    if (!supabaseUrl || !serviceKey) {
      throw new BusinessRuleError(
        'ATTACHMENT_STORAGE_NOT_CONFIGURED',
        'Supabase Storage is not configured on the server.',
      );
    }

    const safeFieldSegment = String(payload.fieldId || kind).replace(/[^a-zA-Z0-9_-]/g, '_');
    const storagePath = `events/${input.eventId}/registrations/${input.userId}/${safeFieldSegment}/${crypto.randomUUID()}.${ext}`;

    const uploadRes = await fetch(
      `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/${ATTACHMENT_BUCKET}/${storagePath}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
          'Content-Type': mimeType,
          'x-upsert': 'false',
        },
        body: buffer,
      },
    );

    if (!uploadRes.ok) {
      console.error(`[Attachment Upload Failed] status=${uploadRes.status}`);
      throw new BusinessRuleError(
        'UPLOAD_FAILED',
        'Your file could not be uploaded. Please try again.',
      );
    }

    const safeDisplayName = String(payload.fileName || `attachment.${ext}`)
      .replace(/[^\w.\- ()]/g, '_')
      .slice(0, 120);

    return {
      bucket: ATTACHMENT_BUCKET,
      storagePath,
      fileName: safeDisplayName,
      mimeType,
      sizeBytes: buffer.byteLength,
      kind,
      verificationStatus: 'pending_verification',
    };
  }

  async registerStudent(
    eventId: string,
    student: UserAccount,
    answers: Record<string, FormAnswerValue>,
  ): Promise<Registration> {
    const event = await this.adapter.getEventById(eventId);
    if (!event) throw new NotFoundError('Event not found');

    if (event.status !== 'published' && event.status !== 'registration_open') {
      throw new BusinessRuleError(
        'EVENT_NOT_OPEN',
        `Registrations are not currently open for this event (${event.status.replace('_', ' ')})`,
      );
    }

    const now = Date.now();
    if (event.registrationOpensAt && now < new Date(event.registrationOpensAt).getTime()) {
      throw new BusinessRuleError(
        'REGISTRATION_NOT_OPEN_YET',
        `Registration opens on ${new Date(event.registrationOpensAt).toLocaleString()}`,
      );
    }
    if (event.registrationDeadline && now > new Date(event.registrationDeadline).getTime()) {
      throw new BusinessRuleError(
        'REGISTRATION_DEADLINE_PASSED',
        'Registration deadline for this event has passed',
      );
    }

    validateStudentEligibility(student, event.eligibilityRules);

    const publishedVersion = this.adapter.getPublishedFormVersion
      ? await this.adapter.getPublishedFormVersion(eventId)
      : null;
    if (!publishedVersion) {
      throw new BusinessRuleError(
        'FORM_NOT_PUBLISHED',
        'Registration form has not been published yet',
      );
    }

    const sanitizedAnswers = validateFormSubmissionAnswers(publishedVersion.fields, answers);

    const registration = await this.adapter.createRegistration({
      eventId,
      studentId: student.id,
      studentName: student.name,
      studentEmail: student.email,
      answers: sanitizedAnswers,
      qrToken: '',
      formVersion: publishedVersion.version,
      formVersionId: publishedVersion.id,
    });

    const isWaitlisted = registration.status === 'waitlisted';
    await this.adapter.createNotification({
      userId: student.id,
      title: isWaitlisted
        ? `Waitlist Joined (#${registration.waitlistPosition ?? 1}): ${registration.eventTitle}`
        : `Registration Confirmed: ${registration.eventTitle}`,
      message: isWaitlisted
        ? `Event capacity is currently full. You are #${registration.waitlistPosition ?? 1} on the automatic FIFO waitlist.`
        : 'Your registration is confirmed. Your ticket will be available once the club releases tickets.',
      category: 'registration',
      link: '/app/student/registrations',
    });

    return registration;
  }

  async cancelStudentRegistration(
    eventId: string,
    student: UserAccount,
  ): Promise<{
    cancelled: Registration;
    promotedUserId?: string | null;
    promotedRegistrationId?: string | null;
  }> {
    if (!this.adapter.cancelRegistration) {
      throw new BusinessRuleError(
        'CANCEL_NOT_SUPPORTED',
        'Registration cancellation is not supported by active adapter',
      );
    }
    const result = await this.adapter.cancelRegistration(eventId, student.id);

    await this.adapter.createNotification({
      userId: student.id,
      title: `Registration Cancelled: ${result.cancelled.eventTitle}`,
      message: `Your registration for ${result.cancelled.eventTitle} has been cancelled.`,
      category: 'registration',
      link: '/app/student/registrations',
    });

    if (result.promotedUserId) {
      await this.adapter.createNotification({
        userId: result.promotedUserId,
        title: `Waitlist Promoted: ${result.cancelled.eventTitle}`,
        message: `A confirmed seat opened up and you have been promoted from the waitlist for ${result.cancelled.eventTitle}. Your ticket will be available once the club releases tickets.`,
        category: 'registration',
        link: '/app/student/registrations',
      });
    }

    await this.adapter.appendAuditLog({
      actorId: student.id,
      actorName: student.name,
      actorContext: 'Student Portal',
      action: 'CANCELLED_EVENT_REGISTRATION',
      targetType: 'event',
      targetId: eventId,
      targetLabel: result.cancelled.eventTitle || eventId,
      details: result.promotedUserId
        ? `Cancelled registration and promoted waitlisted registration ${result.promotedRegistrationId}.`
        : 'Cancelled event registration.',
    });

    return result;
  }

  async listForEvent(eventId: string): Promise<Registration[]> {
    const ev = await this.adapter.getEventById(eventId);
    if (!ev) throw new NotFoundError('Event not found');
    return this.adapter.listRegistrationsForEvent(eventId);
  }

  async listForEventPaginated(
    eventId: string,
    opts?: {page?: number; pageSize?: number; search?: string; status?: string},
  ): Promise<PaginatedResult<Registration>> {
    const ev = await this.adapter.getEventById(eventId);
    if (!ev) throw new NotFoundError('Event not found');
    if (this.adapter.listRegistrationsForEventPaginated) {
      return this.adapter.listRegistrationsForEventPaginated(eventId, opts);
    }
    const items = await this.adapter.listRegistrationsForEvent(eventId);
    const page = Math.max(1, opts?.page ?? 1);
    const pageSize = Math.max(1, Math.min(100, opts?.pageSize ?? 25));
    const filtered = items.filter((item) => {
      if (opts?.status && opts.status !== 'all' && item.status !== opts.status) return false;
      if (opts?.search) {
        const q = opts.search.toLowerCase();
        return (
          item.studentName.toLowerCase().includes(q) ||
          item.studentEmail.toLowerCase().includes(q) ||
          item.qrToken.toLowerCase().includes(q)
        );
      }
      return true;
    });
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      pagination: {page, pageSize, total, totalPages},
    };
  }

  async listForStudent(studentId: string): Promise<Registration[]> {
    return this.adapter.listRegistrationsForStudent(studentId);
  }

  async getRegistrationById(registrationId: string): Promise<Registration> {
    const reg = await this.adapter.getRegistrationById(registrationId);
    if (!reg) throw new NotFoundError('Registration not found');
    return reg;
  }

  async exportCsv(eventId: string): Promise<{filename: string; csv: string}> {
    const ev = await this.adapter.getEventById(eventId);
    if (!ev) throw new NotFoundError('Event not found');

    const rows = this.adapter.listRegistrationsForEventPaginated
      ? (
          await this.adapter.listRegistrationsForEventPaginated(eventId, {
            page: 1,
            pageSize: env.maxCsvExportRows,
          })
        ).items
      : (await this.adapter.listRegistrationsForEvent(eventId)).slice(0, env.maxCsvExportRows);

    const versionFieldsMap = new Map<number, FormField[]>();
    const currentForm = await this.adapter.getRegistrationForm(eventId);
    const fieldOrder: Array<{id: string; label: string}> = [];
    const seenFieldIds = new Set<string>();

    const registerFields = (fields: FormField[]) => {
      for (const f of fields) {
        if (!seenFieldIds.has(f.id)) {
          seenFieldIds.add(f.id);
          fieldOrder.push({id: f.id, label: f.label});
        }
      }
    };

    const distinctVersions = [...new Set(rows.map((r) => r.formVersion ?? 1))];
    if (this.adapter.getPublishedFormVersion) {
      await Promise.all(
        distinctVersions.map(async (version) => {
          const snap = await this.adapter.getPublishedFormVersion!(eventId, version);
          if (snap) {
            versionFieldsMap.set(version, snap.fields);
            registerFields(snap.fields);
          }
        }),
      );
    }
    registerFields(currentForm.fields);

    const headers = [
      'Registration ID',
      'Student Name',
      'Student Email',
      'Status',
      'Waitlist Position',
      'Attendance',
      'Form Version',
      'Submitted At',
      ...fieldOrder.map((f) => f.label),
    ];

    const lines = [headers.map((h) => escapeCsvCell(h)).join(',')];
    for (const r of rows) {
      const baseCells = [
        r.id,
        r.studentName,
        r.studentEmail,
        r.status,
        r.waitlistPosition ?? '',
        r.qrUsedAt ? `Checked In (${r.qrUsedAt})` : 'Not Checked In',
        `v${r.formVersion ?? 1}`,
        r.createdAt,
      ];
      const answerCells = fieldOrder.map((f) => {
        const val = r.answers[f.id];
        if (Array.isArray(val)) return val.join('; ');
        if (typeof val === 'boolean') return val ? 'Yes' : 'No';
        return val ?? '';
      });
      lines.push([...baseCells, ...answerCells].map((c) => escapeCsvCell(c)).join(','));
    }

    const safeSlug = ev.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);

    return {
      filename: `registrations-${safeSlug || eventId}.csv`,
      csv: lines.join('\r\n'),
    };
  }
}