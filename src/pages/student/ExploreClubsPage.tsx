import React, {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Compass, Lock, Search, Users} from 'lucide-react';
import {Link} from 'react-router-dom';
import {CLUB_CATEGORIES, CLUB_TYPE_LABELS} from '../../../shared/constants/permissions.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Card} from '../../components/ui/FormControls.tsx';
import {ClubLogo, LoadingSkeleton} from '../../components/ui/Feedback.tsx';
import {useAuth} from '../../context/AuthContext.tsx';

export const ExploreClubsPage: React.FC = () => {
  const {followedClubIds} = useAuth();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [sortBy, setSortBy] = useState<'followers' | 'name' | 'events'>('followers');

  const {data: clubs = [], isLoading} = useQuery({
    queryKey: ['clubs', {search, category, sortBy}],
    queryFn: () => apiClient.listClubs({search, category, sortBy}),
  });

  const {data: hofStatus} = useQuery({
    queryKey: ['hall-of-fame-status'],
    queryFn: () => apiClient.getHallOfFameStatus(),
  });

  const isSelectionClosed = hofStatus ? !hofStatus.selectionOpen : false;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium text-violet-700">Student Clubs</p>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">
            Explore Clubs
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Discover active campus communities and open their profiles.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600">
          <Compass className="h-3.5 w-3.5" />
          {clubs.length} active clubs
        </div>
      </div>

      {isSelectionClosed && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Club selection is currently closed by the institution.</p>
            <p className="mt-0.5 text-amber-800">
              You can still browse all active clubs and view your existing followed clubs, but
              following or unfollowing clubs is temporarily paused.
            </p>
          </div>
        </div>
      )}

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_180px]">
          <label className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search clubs"
              className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-violet-400"
            />
          </label>
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-violet-400"
          >
            <option value="All">All categories</option>
            {CLUB_CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <select
            value={sortBy}
            onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-violet-400"
          >
            <option value="followers">Most followed</option>
            <option value="name">Name</option>
            <option value="events">Upcoming events</option>
          </select>
        </div>
      </Card>

      {isLoading ? (
        <LoadingSkeleton rows={6} />
      ) : clubs.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm font-medium text-slate-800">No clubs match these filters.</p>
          <p className="mt-1 text-xs text-slate-500">Try another category or search term.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {clubs.map((club) => (
            <Link
              key={club.id}
              to={`/app/student/clubs/${club.id}`}
              className="block rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-500"
            >
              <Card className="h-full p-5 transition-shadow hover:shadow-md">
                <div className="flex items-start gap-3">
                  <ClubLogo name={club.name} logoUrl={club.logoUrl} size="md" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{club.name}</p>
                    <p className="mt-0.5 text-xs text-violet-700">
                      {CLUB_TYPE_LABELS[club.clubType]} · {club.category}
                    </p>
                    {followedClubIds.includes(club.id) && (
                      <span className="mt-1 inline-block rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
                        Following
                      </span>
                    )}
                  </div>
                </div>
                <p className="mt-4 line-clamp-2 text-sm text-slate-600">{club.tagline}</p>
                <div className="mt-4 flex items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" />
                    {club.followerCount} followers
                  </span>
                  <span>{club.upcomingEventsCount} upcoming events</span>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};