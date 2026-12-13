import React, {useMemo, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Award, Calendar, Cpu, Globe, Instagram, Linkedin, Lock, Palette, Trophy, Users} from 'lucide-react';
import {Link} from 'react-router-dom';
import {CLUB_TYPE_LABELS} from '../../../shared/constants/permissions.ts';
import type {ClubType, HallOfFameEntry} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {ClubLogo, EmptyState, LoadingSkeleton, SafeExternalLink} from '../../components/ui/Feedback.tsx';
import {Card} from '../../components/ui/FormControls.tsx';

type LeaderboardFilter = 'all' | ClubType;

interface PodiumSectionProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  accentClass: string;
  entries: HallOfFameEntry[];
  useTrackRank?: boolean;
  isFinal?: boolean;
}

const PodiumSection: React.FC<PodiumSectionProps> = ({
  title,
  subtitle,
  icon,
  accentClass,
  entries,
  useTrackRank = false,
  isFinal = false,
}) => {
  const podiumEntries = entries.filter((entry) => {
    const rank = useTrackRank ? entry.trackRank : entry.rank;
    return rank <= 3;
  });

  return (
    <section className="space-y-3">
      <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-end">
        <div className="flex items-center gap-2.5">
          <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${accentClass}`}>
            {icon}
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>
        <span className="text-xs font-medium text-slate-500">
          {entries.length} active {entries.length === 1 ? 'club' : 'clubs'}{' '}
          {isFinal ? 'finalized' : 'ranked'}
        </span>
      </div>

      {podiumEntries.length === 0 ? (
        <Card className="p-6 text-center text-xs text-slate-500">
          No active clubs in this category yet.
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {podiumEntries.map((entry, idx) => {
            const displayRank = useTrackRank ? entry.trackRank : entry.rank;
            const displayTieCount = useTrackRank ? entry.trackTieCount : entry.tieCount;
            const isFirst = displayRank === 1;
            const medalLabels: Record<number, string> = {
              1: '1st Place',
              2: '2nd Place',
              3: '3rd Place',
            };
            const medalBadge =
              medalLabels[displayRank] ||
              (idx === 0 ? '1st Place' : idx === 1 ? '2nd Place' : '3rd Place');

            return (
              <Card
                key={`${title}-${entry.club.id}`}
                className={`relative flex flex-col justify-between p-5 transition hover:border-slate-300 ${
                  isFirst ? 'border-amber-300 bg-amber-50/20' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        displayRank === 1
                          ? 'bg-amber-100 text-amber-900'
                          : displayRank === 2
                            ? 'bg-slate-200 text-slate-800'
                            : 'bg-orange-100 text-orange-900'
                      }`}
                    >
                      <Award className="h-3.5 w-3.5" />
                      {isFinal ? `Final Rank #${displayRank}` : `Rank #${displayRank}`}
                      {displayTieCount > 1 ? ' (Tied)' : ` · ${medalBadge}`}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {displayTieCount > 1 && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {displayTieCount}-way tie
                        </span>
                      )}
                      {!useTrackRank && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            entry.club.clubType === 'tech'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {CLUB_TYPE_LABELS[entry.club.clubType]}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-3">
                    <ClubLogo name={entry.club.name} logoUrl={entry.club.logoUrl} size="md" />
                    <div className="min-w-0">
                      <Link
                        to={`/app/student/clubs/${entry.club.id}`}
                        className="block truncate font-display text-base font-semibold text-slate-900 hover:text-violet-700"
                      >
                        {entry.club.name}
                      </Link>
                      <p className="text-xs text-slate-500">{entry.club.category}</p>
                    </div>
                  </div>

                  <p className="mt-3 line-clamp-2 text-xs text-slate-600">{entry.club.tagline}</p>
                </div>

                <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-900 tabular-nums">
                      <Users className="h-3.5 w-3.5 text-violet-600" />
                      {entry.followerCount} followers
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Calendar className="h-3.5 w-3.5 text-slate-400" />
                      {entry.eventsHosted} events
                    </span>
                  </div>

                  {(entry.club.websiteUrl || entry.club.linkedinUrl || entry.club.instagramUrl) && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      {entry.club.websiteUrl && (
                        <SafeExternalLink
                          href={entry.club.websiteUrl}
                          className="inline-flex items-center gap-1 font-medium text-slate-700 hover:underline"
                        >
                          <Globe className="h-3 w-3" />
                          Website
                        </SafeExternalLink>
                      )}
                      {entry.club.linkedinUrl && (
                        <SafeExternalLink
                          href={entry.club.linkedinUrl}
                          className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline"
                        >
                          <Linkedin className="h-3 w-3" />
                          LinkedIn
                        </SafeExternalLink>
                      )}
                      {entry.club.instagramUrl && (
                        <SafeExternalLink
                          href={entry.club.instagramUrl}
                          className="inline-flex items-center gap-1 font-medium text-pink-700 hover:underline"
                        >
                          <Instagram className="h-3 w-3" />
                          Instagram
                        </SafeExternalLink>
                      )}
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const HallOfFamePage: React.FC = () => {
  const [tableFilter, setTableFilter] = useState<LeaderboardFilter>('all');

  const {data: hofStatus} = useQuery({
    queryKey: ['hall-of-fame-status'],
    queryFn: () => apiClient.getHallOfFameStatus(),
  });

  const selectionOpen = hofStatus?.selectionOpen ?? true;
  const isFinal = !selectionOpen || Boolean(hofStatus?.finalRankingsPublished);

  const {data: entries = [], isLoading} = useQuery({
    queryKey: ['hall-of-fame'],
    queryFn: () => apiClient.getHallOfFame(),
  });

  const techEntries = useMemo(
    () => entries.filter((e) => e.club.clubType === 'tech'),
    [entries],
  );

  const nonTechEntries = useMemo(
    () => entries.filter((e) => e.club.clubType === 'non_tech'),
    [entries],
  );

  const tableEntries = useMemo(() => {
    if (tableFilter === 'tech') return techEntries;
    if (tableFilter === 'non_tech') return nonTechEntries;
    return entries;
  }, [entries, techEntries, nonTechEntries, tableFilter]);

  return (
    <div className="space-y-8">
      <div>
        <div
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
            isFinal
              ? 'bg-violet-100 text-violet-900 border border-violet-200'
              : 'bg-amber-50 text-amber-800'
          }`}
        >
          {isFinal ? (
            <>
              <Lock className="h-3.5 w-3.5" />
              Final Hall of Fame Rankings Published · Club Selection Locked
            </>
          ) : (
            <>
              <Trophy className="h-3.5 w-3.5" />
              Live Student Follower Leaderboard
            </>
          )}
        </div>

        <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
          {isFinal ? 'CampusVerse Hall of Fame — Final Rankings' : 'CampusVerse Hall of Fame'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {isFinal
            ? 'Club selection has been closed by Institution Administration. Final 1st, 2nd, and 3rd place rankings across Overall, Tech, and Non-Tech categories are locked below.'
            : 'Top 1st, 2nd, and 3rd ranked clubs across Overall Campus Leaders, Tech Clubs, and Non-Tech Clubs. Ties share identical ranks automatically.'}
        </p>

        {isFinal && (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900">
            <Lock className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Club selection is currently closed by the institution. Existing club selections and
              rankings remain intact.
              {hofStatus?.updatedAt
                ? ` Finalized ${new Date(hofStatus.updatedAt).toLocaleString()}.`
                : ''}
            </span>
          </div>
        )}
      </div>

      {isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No active clubs ranked yet"
          description="Active clubs will appear here once students begin following campus organizations."
          icon={undefined}
        />
      ) : (
        <>
          <PodiumSection
            title="1. Overall Campus Top 3"
            subtitle={
              isFinal
                ? 'Final top-ranked clubs across every active club on campus'
                : 'Highest follower counts across every active club on campus'
            }
            icon={<Trophy className="h-4 w-4 text-amber-700" />}
            accentClass="bg-amber-100"
            entries={entries}
            useTrackRank={false}
            isFinal={isFinal}
          />

          <PodiumSection
            title="2. Tech Clubs Top 3"
            subtitle="Leading engineering, AI/ML, cybersecurity, and hardware communities"
            icon={<Cpu className="h-4 w-4 text-indigo-700" />}
            accentClass="bg-indigo-100"
            entries={techEntries}
            useTrackRank={true}
            isFinal={isFinal}
          />

          <PodiumSection
            title="3. Non-Tech Clubs Top 3"
            subtitle="Leading design, cultural, literary, entrepreneurship, social, and sports clubs"
            icon={<Palette className="h-4 w-4 text-emerald-700" />}
            accentClass="bg-emerald-100"
            entries={nonTechEntries}
            useTrackRank={true}
            isFinal={isFinal}
          />

          <Card className="overflow-hidden">
            <div className="flex flex-col justify-between gap-3 border-b border-slate-200 bg-slate-50 px-6 py-3.5 sm:flex-row sm:items-center">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                {isFinal ? 'Final Standings' : 'Complete Standings'}
              </h2>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                {(
                  [
                    {id: 'all', label: `All Clubs (${entries.length})`},
                    {id: 'tech', label: `Tech Clubs (${techEntries.length})`},
                    {id: 'non_tech', label: `Non-Tech Clubs (${nonTechEntries.length})`},
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTableFilter(tab.id)}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      tableFilter === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">
                      {isFinal
                        ? tableFilter === 'all'
                          ? 'Final Overall Rank'
                          : 'Final Track Rank'
                        : tableFilter === 'all'
                          ? 'Overall Rank'
                          : 'Track Rank'}
                    </th>
                    <th className="px-6 py-3">Club</th>
                    <th className="px-6 py-3">Track</th>
                    <th className="px-6 py-3">Category</th>
                    <th className="px-6 py-3 text-right">Events Hosted</th>
                    <th className="px-6 py-3 text-right">Followers</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tableEntries.map((entry) => {
                    const rank = tableFilter === 'all' ? entry.rank : entry.trackRank;
                    const tieCount = tableFilter === 'all' ? entry.tieCount : entry.trackTieCount;
                    return (
                      <tr key={entry.club.id} className="hover:bg-slate-50/80">
                        <td className="px-6 py-3.5 font-mono font-semibold text-slate-900">
                          #{rank}
                          {tieCount > 1 && (
                            <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-sans font-normal text-slate-600">
                              Tie
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-3.5">
                          <div className="flex items-center gap-3">
                            <ClubLogo name={entry.club.name} logoUrl={entry.club.logoUrl} size="sm" />
                            <div>
                              <Link
                                to={`/app/student/clubs/${entry.club.id}`}
                                className="font-medium text-slate-900 hover:text-violet-700"
                              >
                                {entry.club.name}
                              </Link>
                              <p className="text-xs text-slate-500">{entry.club.tagline}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-3.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              entry.club.clubType === 'tech'
                                ? 'bg-indigo-50 text-indigo-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {CLUB_TYPE_LABELS[entry.club.clubType]}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 text-slate-600">{entry.club.category}</td>
                        <td className="px-6 py-3.5 text-right font-mono text-slate-700 tabular-nums">
                          {entry.eventsHosted}
                        </td>
                        <td className="px-6 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {entry.followerCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
};