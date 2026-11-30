import React from 'react';
import {zodResolver} from '@hookform/resolvers/zod';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useForm} from 'react-hook-form';
import {z} from 'zod';
import {Globe, Instagram, Linkedin} from 'lucide-react';
import {
  CLUB_CATEGORIES,
  CLUB_TYPES,
  CLUB_TYPE_LABELS,
} from '../../../shared/constants/permissions.ts';
import {updateClubSchema} from '../../../shared/schemas/validation.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {Card, Input, Select, Textarea} from '../../components/ui/FormControls.tsx';
import {LoadingSkeleton, SafeExternalLink} from '../../components/ui/Feedback.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

type ClubProfileForm = z.input<typeof updateClubSchema>;

export const ClubProfilePage: React.FC = () => {
  const {activeClubId, refreshSession} = useAuth();
  const {toast} = useToast();
  const queryClient = useQueryClient();

  const {data: club, isLoading} = useQuery({
    queryKey: ['club', activeClubId],
    queryFn: () => apiClient.getClubDetail(activeClubId!),
    enabled: Boolean(activeClubId),
  });

  const {
    register,
    handleSubmit,
    formState: {errors, isSubmitting},
  } = useForm<ClubProfileForm>({
    resolver: zodResolver(updateClubSchema),
    values: club
      ? {
          name: club.name,
          clubType: club.clubType,
          category: club.category,
          tagline: club.tagline,
          description: club.description,
          meetingSchedule: club.meetingSchedule,
          contactEmail: club.contactEmail,
          websiteUrl: club.websiteUrl || '',
          linkedinUrl: club.linkedinUrl || '',
          instagramUrl: club.instagramUrl || '',
        }
      : undefined,
  });

  const updateMutation = useMutation({
    mutationFn: (values: ClubProfileForm) => {
      const parsed = updateClubSchema.parse(values);
      return apiClient.updateClub(activeClubId!, parsed);
    },
    onSuccess: async () => {
      await Promise.all([
        refreshSession(),
        queryClient.invalidateQueries({queryKey: ['club', activeClubId]}),
        queryClient.invalidateQueries({queryKey: ['clubs']}),
        queryClient.invalidateQueries({queryKey: ['hall-of-fame']}),
      ]);
      toast.success('Club profile updated');
    },
    onError: (err) => {
      toast.error('Failed to update club profile', err instanceof Error ? err.message : undefined);
    },
  });

  if (isLoading || !club) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Club Profile Editor</h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage how {club.name} appears in Explore Clubs and the Hall of Fame.
        </p>
      </div>

      <Card className="p-6">
        <form
          onSubmit={handleSubmit((vals) => updateMutation.mutate(vals))}
          className="space-y-4"
        >
          <Input label="Club Name" error={errors.name?.message} {...register('name')} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Select
              label="Club Track"
              error={errors.clubType?.message}
              options={CLUB_TYPES.map((t) => ({label: CLUB_TYPE_LABELS[t], value: t}))}
              {...register('clubType')}
            />
            <Select
              label="Category"
              error={errors.category?.message}
              options={CLUB_CATEGORIES.map((c) => ({label: c, value: c}))}
              {...register('category')}
            />
            <Input
              label="Contact Email"
              type="email"
              error={errors.contactEmail?.message}
              {...register('contactEmail')}
            />
          </div>
          <Input label="Tagline" error={errors.tagline?.message} {...register('tagline')} />
          <Textarea
            label="Full Description"
            rows={4}
            error={errors.description?.message}
            {...register('description')}
          />
          <Input
            label="Meeting Schedule & Venue"
            error={errors.meetingSchedule?.message}
            {...register('meetingSchedule')}
          />

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="Official Website (optional)"
              placeholder="https://club.vitbhopal.ac.in"
              error={errors.websiteUrl?.message}
              {...register('websiteUrl')}
            />
            <Input
              label="LinkedIn Page (optional)"
              placeholder="https://www.linkedin.com/company/..."
              error={errors.linkedinUrl?.message}
              {...register('linkedinUrl')}
            />
            <Input
              label="Instagram (URL or @handle)"
              placeholder="https://www.instagram.com/clubhandle/"
              error={errors.instagramUrl?.message}
              {...register('instagramUrl')}
            />
          </div>

          {(club.websiteUrl || club.linkedinUrl || club.instagramUrl) && (
            <div className="flex flex-wrap items-center gap-4 pt-1">
              {club.websiteUrl && (
                <SafeExternalLink
                  href={club.websiteUrl}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:underline"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Website
                </SafeExternalLink>
              )}
              {club.linkedinUrl && (
                <SafeExternalLink
                  href={club.linkedinUrl}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:underline"
                >
                  <Linkedin className="h-3.5 w-3.5" />
                  LinkedIn
                </SafeExternalLink>
              )}
              {club.instagramUrl && (
                <SafeExternalLink
                  href={club.instagramUrl}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-pink-700 hover:underline"
                >
                  <Instagram className="h-3.5 w-3.5" />
                  Instagram
                </SafeExternalLink>
              )}
            </div>
          )}

          <Button type="submit" loading={isSubmitting || updateMutation.isPending}>
            Save Club Profile
          </Button>
        </form>
      </Card>
    </div>
  );
};