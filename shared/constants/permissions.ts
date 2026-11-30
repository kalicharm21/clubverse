export const MAX_FOLLOWED_CLUBS = 2;
export const MAX_CORE_SCANNERS_PER_CLUB = 4;

export const API_PREFIX = '/api/v1';

export const CLUB_ROLES = ['president', 'vice_president', 'core_member'] as const;
export type ClubRoleValue = (typeof CLUB_ROLES)[number];

export const CLUB_ROLE_LABELS: Record<ClubRoleValue, string> = {
  president: 'President',
  vice_president: 'Vice President',
  core_member: 'Core Member',
};

export function isClubOfficerRole(role: string | undefined | null): boolean {
  return role === 'president' || role === 'vice_president';
}

export const CORE_MEMBER_PERMISSIONS = [
  'MANAGE_EVENTS',
  'MANAGE_FORMS',
  'VIEW_REGISTRATIONS',
  'SCAN_ATTENDANCE',
  'SUBMIT_EVENT_REPORTS',
  'SUBMIT_FINANCE_REPORTS',
  'PUBLISH_CLUB_ANNOUNCEMENTS',
  'PUBLISH_EVENT_ANNOUNCEMENTS',
  'PUBLISH_INSTITUTION_ANNOUNCEMENTS',
] as const;

export type CoreMemberPermission = (typeof CORE_MEMBER_PERMISSIONS)[number];

/**
 * Default permissions granted to Club Presidents & Vice Presidents.
 * PUBLISH_INSTITUTION_ANNOUNCEMENTS is intentionally excluded and may only be
 * explicitly granted or revoked by a Super Admin.
 */
export const DEFAULT_OFFICER_PERMISSIONS: readonly CoreMemberPermission[] = [
  'MANAGE_EVENTS',
  'MANAGE_FORMS',
  'VIEW_REGISTRATIONS',
  'SCAN_ATTENDANCE',
  'SUBMIT_EVENT_REPORTS',
  'SUBMIT_FINANCE_REPORTS',
  'PUBLISH_CLUB_ANNOUNCEMENTS',
  'PUBLISH_EVENT_ANNOUNCEMENTS',
] as const;

export function normalizePermissionInput(value: string): CoreMemberPermission | null {
  const trimmed = value.trim();
  if (trimmed === 'can_scan_qr') return 'SCAN_ATTENDANCE';
  if (trimmed === 'can_publish_club_announcements') return 'PUBLISH_CLUB_ANNOUNCEMENTS';
  if (trimmed === 'can_publish_event_announcements') return 'PUBLISH_EVENT_ANNOUNCEMENTS';
  if (trimmed === 'can_publish_institution_wide_announcements') {
    return 'PUBLISH_INSTITUTION_ANNOUNCEMENTS';
  }
  if ((CORE_MEMBER_PERMISSIONS as readonly string[]).includes(trimmed)) {
    return trimmed as CoreMemberPermission;
  }
  return null;
}

export const PERMISSION_LABELS: Record<CoreMemberPermission, string> = {
  MANAGE_EVENTS: 'Manage Events',
  MANAGE_FORMS: 'Manage Forms',
  VIEW_REGISTRATIONS: 'View Registrations',
  SCAN_ATTENDANCE: 'Scan Attendance QR',
  SUBMIT_EVENT_REPORTS: 'Submit Event Reports',
  SUBMIT_FINANCE_REPORTS: 'Submit Financial Reports',
  PUBLISH_CLUB_ANNOUNCEMENTS: 'Publish Club Announcements',
  PUBLISH_EVENT_ANNOUNCEMENTS: 'Publish Event Announcements',
  PUBLISH_INSTITUTION_ANNOUNCEMENTS: 'Publish Institution-Wide Announcements',
};

export const FORM_FIELD_TYPES = [
  'text',
  'textarea',
  'email',
  'phone',
  'number',
  'select',
  'radio',
  'checkboxes',
  'checkbox',
  'url',
] as const;

export type FormFieldTypeValue = (typeof FORM_FIELD_TYPES)[number];

export const EVENT_STATUSES = [
  'draft',
  'published',
  'registration_open',
  'registration_closed',
  'completed',
  'cancelled',
] as const;

export const ANNOUNCEMENT_AUDIENCE_TYPES = ['all_students', 'event_registrants'] as const;
export type AnnouncementAudienceTypeValue = (typeof ANNOUNCEMENT_AUDIENCE_TYPES)[number];

export const ANNOUNCEMENT_PRIORITIES = ['normal', 'high', 'urgent'] as const;
export type AnnouncementPriorityValue = (typeof ANNOUNCEMENT_PRIORITIES)[number];

export const ANNOUNCEMENT_STATUSES = [
  'draft',
  'published',
  'unpublished',
  'archived',
  'expired',
  'deleted',
] as const;
export type AnnouncementStatusValue = (typeof ANNOUNCEMENT_STATUSES)[number];

export const INVITATION_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'expired',
  'revoked',
] as const;
export type InvitationStatusValue = (typeof INVITATION_STATUSES)[number];

export const CLUB_TYPES = ['tech', 'non_tech'] as const;
export type ClubType = (typeof CLUB_TYPES)[number];

export const CLUB_TYPE_LABELS: Record<ClubType, string> = {
  tech: 'Tech Club',
  non_tech: 'Non-Tech Club',
};

export const CLUB_CATEGORIES = [
  'Technology',
  'Design',
  'Music & Arts',
  'Debate & Literary',
  'Robotics & Hardware',
  'Entrepreneurship',
  'Social Impact',
  'Sports & Athletics',
] as const;

export type ClubCategory = (typeof CLUB_CATEGORIES)[number];

export function inferClubTypeFromCategory(category: string): ClubType {
  return category === 'Technology' || category === 'Robotics & Hardware' ? 'tech' : 'non_tech';
}

export const EVENT_CATEGORIES = [
  'Hackathon',
  'Workshop',
  'Seminar',
  'Competition',
  'Cultural',
  'Networking',
] as const;

export type EventCategory = (typeof EVENT_CATEGORIES)[number];