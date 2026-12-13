import React, {useEffect, useMemo, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Eye,
  Lock,
  Plus,
  Rocket,
  Save,
  Trash2,
  Wrench,
} from 'lucide-react';
import {useSearchParams} from 'react-router-dom';
import type {FormField, FormFieldType} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {LoadingSkeleton} from '../../components/ui/Feedback.tsx';
import {Card} from '../../components/ui/FormControls.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

type BuilderFieldType = FormFieldType | 'file';

const CHOICE_TYPES: BuilderFieldType[] = ['select', 'radio', 'checkboxes'];

const FIELD_TYPE_OPTIONS: Array<{value: BuilderFieldType; label: string}> = [
  {value: 'text', label: 'Short Text'},
  {value: 'textarea', label: 'Long Text'},
  {value: 'email', label: 'Email'},
  {value: 'phone', label: 'Phone Number'},
  {value: 'number', label: 'Number'},
  {value: 'select', label: 'Dropdown Select'},
  {value: 'radio', label: 'Radio Choice'},
  {value: 'checkboxes', label: 'Multiple Checkboxes'},
  {value: 'checkbox', label: 'Single Checkbox'},
  {value: 'url', label: 'Website / Portfolio URL'},
  {value: 'file', label: 'Receipt / QR Attachment'},
];

function extractFormError(err: unknown, fallbackTitle: string, fallbackMessage: string) {
  const anyErr = err as {
    status?: number;
    code?: string;
    message?: string;
    requestId?: string;
    details?: {code?: string; title?: string; message?: string; requestId?: string};
  } | null;

  const details = anyErr?.details;
  const code = details?.code || anyErr?.code;
  if (code === 'EVENT_ALREADY_COMPLETED' || anyErr?.status === 409) {
    return {
      title: details?.title || 'Unable to update registration form',
      message:
        details?.message ||
        anyErr?.message ||
        'This event has already been completed. Registration forms for completed events cannot be updated or republished.',
      requestId: details?.requestId || anyErr?.requestId,
    };
  }

  return {
    title: details?.title || fallbackTitle,
    message: details?.message || anyErr?.message || fallbackMessage,
    requestId: details?.requestId || anyErr?.requestId,
  };
}

export const FormBuilderPage: React.FC = () => {
  const {activeClubId} = useAuth();
  const {toast} = useToast();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();

  const {data: events = [], isLoading: eventsLoading} = useQuery({
    queryKey: ['club-events', activeClubId],
    queryFn: () => apiClient.listEvents({clubId: activeClubId!}),
    enabled: Boolean(activeClubId),
  });

  const [selectedEventId, setSelectedEventId] = useState(searchParams.get('eventId') || '');
  const [fields, setFields] = useState<FormField[]>([]);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [mode, setMode] = useState<'builder' | 'preview'>('builder');
  const [formActionError, setFormActionError] = useState<{
    title: string;
    message: string;
    requestId?: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedEventId && events.length > 0) {
      setSelectedEventId(events[0].id);
    }
  }, [events, selectedEventId]);

  const selectedEvent = useMemo(
    () => events.find((ev) => ev.id === selectedEventId) ?? null,
    [events, selectedEventId],
  );
  const isEventCompleted = selectedEvent?.status === 'completed';

  const {data: form, isLoading: formLoading} = useQuery({
    queryKey: ['event-form', selectedEventId],
    queryFn: () => apiClient.getEventForm(selectedEventId),
    enabled: Boolean(selectedEventId),
  });

  useEffect(() => {
    if (form) {
      setFields(form.fields);
      setFormTitle(form.title || 'Event Registration Form');
      setFormDescription(form.description || '');
    }
    setFormActionError(null);
  }, [form, selectedEventId]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.saveEventForm(selectedEventId, fields, {
        title: formTitle.trim() || undefined,
        description: formDescription.trim() || undefined,
      }),
    onSuccess: async (saved) => {
      setFormActionError(null);
      await queryClient.invalidateQueries({queryKey: ['event-form', selectedEventId]});
      toast.success(`Registration form draft saved (v${saved.version})`);
    },
    onError: (err) => {
      const parsed = extractFormError(
        err,
        'Unable to save registration form',
        'Please review your form fields and try again.',
      );
      setFormActionError(parsed);
      toast.error(parsed.title, parsed.message);
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      await apiClient.saveEventForm(selectedEventId, fields, {
        title: formTitle.trim() || undefined,
        description: formDescription.trim() || undefined,
      });
      return apiClient.publishEventForm(selectedEventId);
    },
    onSuccess: async (snapshot) => {
      setFormActionError(null);
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['event-form', selectedEventId]}),
        queryClient.invalidateQueries({queryKey: ['event-form', selectedEventId, 'published']}),
      ]);
      toast.success(
        `Published registration form snapshot v${snapshot.version}`,
        'Student registrations will record answers against this published version.',
      );
    },
    onError: (err) => {
      const parsed = extractFormError(
        err,
        'Unable to publish registration form',
        'Please review your form fields and try again.',
      );
      setFormActionError(parsed);
      toast.error(parsed.title, parsed.message);
    },
  });

  const addField = () => {
    if (isEventCompleted) return;
    setFields((prev) => [
      ...prev,
      {
        id: `fld-${Date.now()}-${prev.length + 1}`,
        label: 'New Question',
        type: 'text',
        required: false,
        placeholder: 'Enter response',
      },
    ]);
  };

  const updateField = (idx: number, patch: Partial<FormField>) => {
    if (isEventCompleted) return;
    setFields((prev) => prev.map((f, i) => (i === idx ? {...f, ...patch} : f)));
  };

  const moveField = (idx: number, dir: -1 | 1) => {
    if (isEventCompleted) return;
    setFields((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeField = (idx: number) => {
    if (isEventCompleted) return;
    setFields((prev) => prev.filter((_, i) => i !== idx));
  };

  if (eventsLoading) return <LoadingSkeleton rows={3} />;

  const publishedVersion = form?.publishedVersion ?? 0;
  const publicationBadgeText =
    form?.status === 'published' && publishedVersion > 0
      ? `Published v${publishedVersion}`
      : publishedVersion > 0
        ? `Draft modified since Published v${publishedVersion}`
        : 'Unpublished Draft';

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Registration Form Builder
            </h1>
            {form && (
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${
                  form.status === 'published'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {publicationBadgeText}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Configure registration fields, save drafts, and publish registration form snapshots
            (draft v{form?.version || 1}
            {publishedVersion > 0
              ? ` · active student snapshot v${publishedVersion}`
              : ' · not yet published to students'}
            ).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setMode('builder')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                mode === 'builder' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
              Builder
            </button>
            <button
              type="button"
              onClick={() => setMode('preview')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                mode === 'preview' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              Preview
            </button>
          </div>

          <Button variant="outline" disabled={isEventCompleted} onClick={addField}>
            <Plus className="h-4 w-4" />
            Add Field
          </Button>
          <Button
            variant="outline"
            loading={saveMutation.isPending}
            disabled={isEventCompleted || !selectedEventId || fields.length === 0}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-4 w-4" />
            Save Draft
          </Button>
          <Button
            loading={publishMutation.isPending}
            disabled={isEventCompleted || !selectedEventId || fields.length === 0}
            onClick={() => publishMutation.mutate()}
          >
            <Rocket className="h-4 w-4" />
            Publish Version
          </Button>
        </div>
      </div>

      {isEventCompleted && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Registration form locked — event completed</p>
            <p className="mt-0.5 text-amber-800">
              This event has already been completed. Its registration form cannot be updated or
              republished. Existing registrations and attachments remain preserved.
            </p>
          </div>
        </div>
      )}

      {formActionError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <div>
            <p className="font-semibold text-red-900">{formActionError.title}</p>
            <p className="mt-0.5">{formActionError.message}</p>
            {formActionError.requestId && (
              <p className="mt-1 font-mono text-[10px] text-red-600">
                Reference ID: {formActionError.requestId}
              </p>
            )}
          </div>
        </div>
      )}

      <Card className="p-4 space-y-4">
        <div>
          <label htmlFor="form-builder-event" className="block text-xs font-medium text-slate-500">
            Target Event
          </label>
          <select
            id="form-builder-event"
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
          >
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title} ({ev.status.replace(/_/g, ' ')})
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-600">Form Title</label>
            <input
              type="text"
              disabled={isEventCompleted}
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600">
              Form Instructions (optional)
            </label>
            <input
              type="text"
              disabled={isEventCompleted}
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder="Guidelines shown to registering students..."
              className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-50"
            />
          </div>
        </div>
      </Card>

      {formLoading ? (
        <LoadingSkeleton rows={3} />
      ) : mode === 'preview' ? (
        <Card className="p-6 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-lg font-semibold text-slate-900">{formTitle}</h2>
            {formDescription && <p className="mt-1 text-xs text-slate-600">{formDescription}</p>}
          </div>
          {fields.map((field) => {
            const fType = field.type as BuilderFieldType;
            return (
              <div key={field.id} className="space-y-1.5">
                {fType === 'checkbox' ? (
                  <label className="flex items-start gap-2 text-xs text-slate-800">
                    <input type="checkbox" disabled className="mt-0.5" />
                    <span>
                      {field.label}
                      {field.required ? ' *' : ''}
                    </span>
                  </label>
                ) : (
                  <>
                    <label className="block text-xs font-medium text-slate-800">
                      {field.label}
                      {field.required ? ' *' : ''}
                    </label>
                    {field.description && (
                      <p className="text-[11px] text-slate-500">{field.description}</p>
                    )}
                    {fType === 'file' ? (
                      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                        Attachment upload (JPG, PNG, WebP, or PDF · max 5 MB)
                      </div>
                    ) : fType === 'textarea' ? (
                      <textarea
                        disabled
                        rows={2}
                        placeholder={field.placeholder}
                        className="block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                      />
                    ) : fType === 'select' ? (
                      <select
                        disabled
                        className="block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                      >
                        {(field.options || []).map((opt) => (
                          <option key={opt}>{opt}</option>
                        ))}
                      </select>
                    ) : fType === 'radio' ? (
                      <div className="space-y-1">
                        {(field.options || []).map((opt) => (
                          <label key={opt} className="flex items-center gap-2 text-xs text-slate-700">
                            <input type="radio" disabled name={`preview-${field.id}`} />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    ) : fType === 'checkboxes' ? (
                      <div className="space-y-1">
                        {(field.options || []).map((opt) => (
                          <label key={opt} className="flex items-center gap-2 text-xs text-slate-700">
                            <input type="checkbox" disabled />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <input
                        disabled
                        type={fType === 'number' ? 'number' : 'text'}
                        placeholder={field.placeholder}
                        className="block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                      />
                    )}
                  </>
                )}
              </div>
            );
          })}
        </Card>
      ) : (
        <div className="space-y-3">
          {fields.map((field, idx) => {
            const fType = field.type as BuilderFieldType;
            return (
              <Card key={field.id} className="p-5 space-y-3">
                <div className="grid gap-4 sm:grid-cols-12 sm:items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-700">Field Label</label>
                    <input
                      type="text"
                      disabled={isEventCompleted}
                      value={field.label}
                      onChange={(e) => updateField(idx, {label: e.target.value})}
                      className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-50"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-700">Field Type</label>
                    <select
                      disabled={isEventCompleted}
                      value={fType}
                      onChange={(e) => {
                        const nextType = e.target.value as BuilderFieldType;
                        updateField(idx, {
                          type: nextType as FormFieldType,
                          options:
                            CHOICE_TYPES.includes(nextType) && !field.options?.length
                              ? ['Option A', 'Option B']
                              : field.options,
                        });
                      }}
                      className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-50"
                    >
                      {FIELD_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer py-2">
                      <input
                        type="checkbox"
                        disabled={isEventCompleted}
                        checked={field.required}
                        onChange={(e) => updateField(idx, {required: e.target.checked})}
                      />
                      Required
                    </label>
                  </div>
                  <div className="sm:col-span-3 flex justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isEventCompleted || idx === 0}
                      aria-label="Move field up"
                      onClick={() => moveField(idx, -1)}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isEventCompleted || idx === fields.length - 1}
                      aria-label="Move field down"
                      onClick={() => moveField(idx, 1)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isEventCompleted || fields.length <= 1}
                      onClick={() => removeField(idx)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Helper Description (optional)
                    </label>
                    <input
                      type="text"
                      disabled={isEventCompleted}
                      value={field.description || ''}
                      onChange={(e) => updateField(idx, {description: e.target.value})}
                      placeholder="Shown below the field label"
                      className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                    />
                  </div>
                  {fType !== 'checkbox' &&
                    fType !== 'radio' &&
                    fType !== 'checkboxes' &&
                    fType !== 'file' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-600">
                          Placeholder
                        </label>
                        <input
                          type="text"
                          disabled={isEventCompleted}
                          value={field.placeholder || ''}
                          onChange={(e) => updateField(idx, {placeholder: e.target.value})}
                          className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                        />
                      </div>
                    )}
                </div>

                {CHOICE_TYPES.includes(fType) && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Choice Options (comma-separated)
                    </label>
                    <input
                      type="text"
                      disabled={isEventCompleted}
                      value={(field.options || []).join(', ')}
                      onChange={(e) =>
                        updateField(idx, {
                          options: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                    />
                  </div>
                )}

                {(fType === 'text' ||
                  fType === 'textarea' ||
                  fType === 'email' ||
                  fType === 'phone' ||
                  fType === 'url' ||
                  fType === 'number') && (
                  <div className="space-y-3 border-t border-slate-100 pt-3">
                    {fType === 'number' ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Min Value
                          </label>
                          <input
                            type="number"
                            disabled={isEventCompleted}
                            value={field.validationRules?.min ?? ''}
                            onChange={(e) =>
                              updateField(idx, {
                                validationRules: {
                                  ...field.validationRules,
                                  min: e.target.value ? Number(e.target.value) : undefined,
                                },
                              })
                            }
                            className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-xs disabled:bg-slate-50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Max Value
                          </label>
                          <input
                            type="number"
                            disabled={isEventCompleted}
                            value={field.validationRules?.max ?? ''}
                            onChange={(e) =>
                              updateField(idx, {
                                validationRules: {
                                  ...field.validationRules,
                                  max: e.target.value ? Number(e.target.value) : undefined,
                                },
                              })
                            }
                            className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-xs disabled:bg-slate-50"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {(fType === 'text' || fType === 'textarea') && (
                          <>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600">
                                Min Length
                              </label>
                              <input
                                type="number"
                                disabled={isEventCompleted}
                                value={field.validationRules?.minLength ?? ''}
                                onChange={(e) =>
                                  updateField(idx, {
                                    validationRules: {
                                      ...field.validationRules,
                                      minLength: e.target.value ? Number(e.target.value) : undefined,
                                    },
                                  })
                                }
                                className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-xs disabled:bg-slate-50"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600">
                                Max Length
                              </label>
                              <input
                                type="number"
                                disabled={isEventCompleted}
                                value={field.validationRules?.maxLength ?? ''}
                                onChange={(e) =>
                                  updateField(idx, {
                                    validationRules: {
                                      ...field.validationRules,
                                      maxLength: e.target.value ? Number(e.target.value) : undefined,
                                    },
                                  })
                                }
                                className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-xs disabled:bg-slate-50"
                              />
                            </div>
                          </>
                        )}
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Regex Pattern (optional)
                          </label>
                          <input
                            type="text"
                            disabled={isEventCompleted}
                            value={field.validationRules?.pattern ?? ''}
                            placeholder="e.g. ^[A-Z0-9]{6,10}$"
                            onChange={(e) =>
                              updateField(idx, {
                                validationRules: {
                                  ...field.validationRules,
                                  pattern: e.target.value || undefined,
                                },
                              })
                            }
                            className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1 font-mono text-xs disabled:bg-slate-50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Regex Error Message (optional)
                          </label>
                          <input
                            type="text"
                            disabled={isEventCompleted}
                            value={field.validationRules?.patternMessage ?? ''}
                            placeholder="e.g. Enter a valid 8-char student code"
                            onChange={(e) =>
                              updateField(idx, {
                                validationRules: {
                                  ...field.validationRules,
                                  patternMessage: e.target.value || undefined,
                                },
                              })
                            }
                            className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-xs disabled:bg-slate-50"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};