import { Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ChronicleGroup } from '../types';
import { Avatar } from './Avatar';

interface ChronicleBarProps {
  groups: ChronicleGroup[];
  onOpenGroup: (groupIndex: number) => void;
  onAddChronicle: () => void;
}

export function ChronicleBar({ groups, onOpenGroup, onAddChronicle }: ChronicleBarProps) {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <section
      aria-label="Chronicles"
      className="ng-surface border rounded-2xl px-4 py-4"
    >
      <div className="flex items-start gap-4 overflow-x-auto no-scrollbar">
        {/* Current user add Chronicle */}
        <button
          type="button"
          onClick={onAddChronicle}
          className="flex flex-col items-center gap-1.5 shrink-0 w-[72px] group"
        >
          <div className="relative">
            <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
            <span
              className="absolute bottom-0 right-0 w-5 h-5 rounded-full flex items-center justify-center border-2 text-white"
              style={{
                borderColor: 'var(--ng-surface)',
                backgroundColor: 'var(--ng-brand-blue)',
              }}
            >
              <Plus className="w-3 h-3" strokeWidth={3} />
            </span>
          </div>
          <span className="text-[11px] font-medium ng-muted truncate w-full text-center">
            Your story
          </span>
        </button>

        {groups.map((group, idx) => (
          <button
            key={group.user.id}
            type="button"
            onClick={() => onOpenGroup(idx)}
            className="flex flex-col items-center gap-1.5 shrink-0 w-[72px] group"
          >
            <Avatar
              src={group.user.avatarUrl}
              name={group.user.displayName}
              size="lg"
              ring
              className="transition-transform duration-150 group-hover:scale-105"
            />
            <span className="text-[11px] font-medium truncate w-full text-center">
              {group.user.username.split('.')[0]}
            </span>
          </button>
        ))}

        {groups.length === 0 && (
          <p className="text-xs ng-muted self-center pl-2">
            Share a Chronicle — expires automatically after 24 hours.
          </p>
        )}
      </div>
    </section>
  );
}
