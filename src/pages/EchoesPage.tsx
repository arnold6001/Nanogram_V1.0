import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  AtSign,
  BarChart2,
  Check,
  Flame,
  Heart,
  MessageCircle,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { RichText } from '../components/RichText';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { buildPublicUrl } from '../lib/appUrl';
import { formatCount, formatRelativeTime } from '../lib/format';
import type { EchoItem, EchoPoll, EchoReplyItem } from '../types';

interface EchoesPageProps {
  onNavigate: (path: string) => void;
}

const ECHO_TOPICS = ['General', 'Campus', 'Music', 'Tech', 'Daily vibe', 'Question'] as const;

export function EchoesPage({ onNavigate }: EchoesPageProps) {
  const { user } = useAuth();
  const { preferences, matchesHiddenWords } = usePreferences();
  const [echoes, setEchoes] = useState<EchoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [topic, setTopic] = useState<string>('General');
  const [showPollFields, setShowPollFields] = useState(false);
  const [pollOptionA, setPollOptionA] = useState('');
  const [pollOptionB, setPollOptionB] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState('');
  const [filterTopic, setFilterTopic] = useState<string>('All');
  const [sortMode, setSortMode] = useState<'latest' | 'popular'>('latest');
  const [copiedEchoId, setCopiedEchoId] = useState<number | null>(null);

  // Replies state
  const [openRepliesId, setOpenRepliesId] = useState<number | null>(null);
  const [repliesByEcho, setRepliesByEcho] = useState<Record<number, EchoReplyItem[]>>({});
  const [loadingRepliesId, setLoadingRepliesId] = useState<number | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const loadEchoes = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ echoes: EchoItem[] }>('/api/echoes');
      setEchoes(res.echoes);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEchoes();
  }, [loadEchoes]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || posting) return;
    const optA = showPollFields ? pollOptionA.trim() : '';
    const optB = showPollFields ? pollOptionB.trim() : '';
    if ((optA && !optB) || (!optA && optB)) {
      setError('Fill in both poll options or close the poll.');
      return;
    }
    setPosting(true);
    setError('');
    try {
      const res = await apiRequest<{ echo: EchoItem }>('/api/echoes', {
        method: 'POST',
        body: { body: trimmed, topic, pollOptionA: optA, pollOptionB: optB },
      });
      setEchoes((prev) => [res.echo, ...prev]);
      setBody('');
      setPollOptionA('');
      setPollOptionB('');
      setShowPollFields(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPosting(false);
    }
  };

  const toggleLike = async (echoId: number) => {
    try {
      const res = await apiRequest<{ isLiked: boolean; likesCount: number }>(`/api/echoes/${echoId}/like`, {
        method: 'POST',
      });
      setEchoes((prev) =>
        prev.map((item) =>
          item.id === echoId ? { ...item, isLiked: res.isLiked, likesCount: res.likesCount } : item
        )
      );
    } catch {
      // ignore transient error
    }
  };

  const votePoll = async (echoId: number, option: 'a' | 'b') => {
    try {
      const res = await apiRequest<{ poll: EchoPoll }>(`/api/echoes/${echoId}/vote`, {
        method: 'POST',
        body: { option },
      });
      setEchoes((prev) => prev.map((item) => (item.id === echoId ? { ...item, poll: res.poll } : item)));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleReplies = async (echoId: number) => {
    if (openRepliesId === echoId) {
      setOpenRepliesId(null);
      setReplyDraft('');
      return;
    }
    setOpenRepliesId(echoId);
    setReplyDraft('');
    setLoadingRepliesId(echoId);
    try {
      const res = await apiRequest<{ replies: EchoReplyItem[] }>(`/api/echoes/${echoId}/replies`);
      setRepliesByEcho((prev) => ({ ...prev, [echoId]: res.replies }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingRepliesId(null);
    }
  };

  const submitReply = async (e: FormEvent, echoId: number) => {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed || sendingReply) return;
    setSendingReply(true);
    setError('');
    try {
      const res = await apiRequest<{ reply: EchoReplyItem; repliesCount: number }>(
        `/api/echoes/${echoId}/replies`,
        {
          method: 'POST',
          body: { body: trimmed },
        }
      );
      setRepliesByEcho((prev) => ({
        ...prev,
        [echoId]: [...(prev[echoId] || []), res.reply],
      }));
      setEchoes((prev) =>
        prev.map((item) => (item.id === echoId ? { ...item, repliesCount: res.repliesCount } : item))
      );
      setReplyDraft('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendingReply(false);
    }
  };

  const deleteReply = async (echoId: number, replyId: number) => {
    try {
      const res = await apiRequest<{ repliesCount: number }>(`/api/echoes/${echoId}/replies/${replyId}`, {
        method: 'DELETE',
      });
      setRepliesByEcho((prev) => ({
        ...prev,
        [echoId]: (prev[echoId] || []).filter((r) => r.id !== replyId),
      }));
      setEchoes((prev) =>
        prev.map((item) => (item.id === echoId ? { ...item, repliesCount: res.repliesCount } : item))
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteEcho = async (echoId: number) => {
    try {
      await apiRequest(`/api/echoes/${echoId}`, { method: 'DELETE' });
      setEchoes((prev) => prev.filter((item) => item.id !== echoId));
      if (openRepliesId === echoId) setOpenRepliesId(null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const shareEcho = async (echo: EchoItem) => {
    const url = buildPublicUrl('/echoes');
    const text = `@${echo.author.username} on Nanogram Echoes: "${echo.body.slice(0, 140)}"`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `@${echo.author.username} on Nanogram Echoes`, text, url });
        return;
      } catch {
        // cancelled or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      setCopiedEchoId(echo.id);
      window.setTimeout(() => setCopiedEchoId((cur) => (cur === echo.id ? null : cur)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const visibleEchoes = echoes
    .filter((e) => {
      if (filterTopic !== 'All' && e.topic !== filterTopic) return false;
      if (matchesHiddenWords(e.body)) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortMode === 'popular') {
        const scoreA = a.likesCount * 2 + (a.repliesCount || 0) * 2 + (a.poll ? a.poll.votesA + a.poll.votesB : 0);
        const scoreB = b.likesCount * 2 + (b.repliesCount || 0) * 2 + (b.poll ? b.poll.votesA + b.poll.votesB : 0);
        if (scoreB !== scoreA) return scoreB - scoreA;
      }
      return b.createdAt - a.createdAt;
    });

  return (
    <div className="max-w-2xl mx-auto px-4 py-5 lg:py-8 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            aria-label="Back to feed"
            className="min-w-[44px] min-h-[44px] rounded-xl ng-surface border ng-border flex items-center justify-center ng-muted hover:opacity-80 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
              <AtSign className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
              <span>Echoes</span>
            </h1>
            <p className="text-xs ng-muted truncate">Quick thoughts, live polls, and replies inside Nanogram</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadEchoes()}
          aria-label="Refresh Echoes"
          className="min-w-[44px] min-h-[44px] rounded-xl ng-surface border ng-border flex items-center justify-center ng-muted hover:opacity-80 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Composer */}
      {user && (
        <form onSubmit={handleSubmit} className="ng-surface border ng-border rounded-2xl p-4 space-y-3">
          <div className="flex items-start gap-3">
            <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
            <div className="flex-1 min-w-0 space-y-2.5">
              <textarea
                rows={3}
                maxLength={360}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Start an Echo... share a quick thought, question, or poll."
                className="w-full bg-transparent text-sm leading-relaxed outline-none resize-none"
                style={{ color: 'var(--ng-text)' }}
              />

              {showPollFields && (
                <div className="p-3 rounded-xl ng-surface-alt border ng-border space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold inline-flex items-center gap-1.5">
                      <BarChart2 className="w-3.5 h-3.5" style={{ color: 'var(--ng-brand-blue)' }} />
                      Live 2-option poll
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPollFields(false);
                        setPollOptionA('');
                        setPollOptionB('');
                      }}
                      aria-label="Remove poll"
                      className="p-1 ng-muted hover:opacity-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={60}
                    value={pollOptionA}
                    onChange={(e) => setPollOptionA(e.target.value)}
                    placeholder="Option A (e.g. Morning coffee)"
                    className="w-full px-3 py-2 rounded-lg border ng-border ng-surface text-xs outline-none min-h-[38px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <input
                    type="text"
                    maxLength={60}
                    value={pollOptionB}
                    onChange={(e) => setPollOptionB(e.target.value)}
                    placeholder="Option B (e.g. Late night tea)"
                    className="w-full px-3 py-2 rounded-lg border ng-border ng-surface text-xs outline-none min-h-[38px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t ng-border">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setShowPollFields((v) => !v)}
                    aria-label="Toggle live poll"
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1 border transition-colors ${
                      showPollFields
                        ? 'border-[var(--ng-brand-blue)] text-[var(--ng-brand-blue)]'
                        : 'ng-border ng-surface-alt ng-muted'
                    }`}
                  >
                    <BarChart2 className="w-3.5 h-3.5" />
                    <span>Poll</span>
                  </button>
                  {ECHO_TOPICS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTopic(t)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        topic === t ? 'ng-btn-primary' : 'ng-surface-alt ng-muted hover:opacity-90'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 ml-auto">
                  <span className="text-[11px] font-mono-num ng-muted">{body.length}/360</span>
                  <button
                    type="submit"
                    disabled={!body.trim() || posting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary min-h-[38px] disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{posting ? 'Posting...' : 'Post Echo'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {error && (
        <div
          className="text-xs px-4 py-2.5 rounded-xl"
          style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
        >
          {error}
        </div>
      )}

      {/* Topic Filter & Sort Toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1">
          {['All', ...ECHO_TOPICS].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilterTopic(t)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[36px] ${
                filterTopic === t ? 'bg-[var(--ng-accent)] text-[var(--ng-accent-fg)]' : 'ng-surface-alt ng-muted'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setSortMode((m) => (m === 'latest' ? 'popular' : 'latest'))}
          title={sortMode === 'popular' ? 'Sorted by Top & Most Voted' : 'Sorted by Latest'}
          className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border min-h-[36px] transition-colors ${
            sortMode === 'popular'
              ? 'ng-btn-primary border-transparent'
              : 'ng-surface ng-border ng-muted'
          }`}
        >
          <Flame className="w-3.5 h-3.5" />
          <span>{sortMode === 'popular' ? 'Popular' : 'Latest'}</span>
        </button>
      </div>

      {/* Echoes Feed */}
      {loading ? (
        <div className="py-12 text-center text-sm ng-muted">Loading Echoes...</div>
      ) : visibleEchoes.length === 0 ? (
        <div className="ng-surface border ng-border rounded-2xl p-10 text-center space-y-2">
          <AtSign className="w-8 h-8 mx-auto ng-muted" />
          <p className="text-sm font-semibold">No Echoes here yet</p>
          <p className="text-xs ng-muted">Start the first conversation or poll above.</p>
        </div>
      ) : (
        <div
          className="divide-y ng-surface border ng-border rounded-2xl overflow-hidden"
          style={{ borderColor: 'var(--ng-border)' }}
        >
          {visibleEchoes.map((echo) => {
            const totalVotes = echo.poll ? echo.poll.votesA + echo.poll.votesB : 0;
            const pctA = totalVotes > 0 && echo.poll ? Math.round((echo.poll.votesA / totalVotes) * 100) : 0;
            const pctB = totalVotes > 0 && echo.poll ? 100 - pctA : 0;
            const repliesOpen = openRepliesId === echo.id;
            const echoReplies = (repliesByEcho[echo.id] || []).filter((r) => !matchesHiddenWords(r.body));

            return (
              <article key={echo.id} className="p-4 flex items-start gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${encodeURIComponent(echo.author.username)}`)}
                  className="shrink-0"
                >
                  <Avatar src={echo.author.avatarUrl} name={echo.author.displayName} size="sm" />
                </button>
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm min-w-0">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/profile/${encodeURIComponent(echo.author.username)}`)}
                        className="font-semibold truncate inline-flex items-center gap-1 hover:underline"
                      >
                        <span className="truncate">{echo.author.username}</span>
                        {echo.author.hasBadge && <VerifiedBadge size="xs" />}
                      </button>
                      {echo.topic && (
                        <>
                          <span className="ng-muted" aria-hidden="true">·</span>
                          <span className="text-xs ng-muted whitespace-nowrap shrink-0">{echo.topic}</span>
                        </>
                      )}
                      <span className="ng-muted" aria-hidden="true">·</span>
                      <span className="text-xs ng-muted font-mono-num whitespace-nowrap shrink-0">
                        {formatRelativeTime(echo.createdAt)}
                      </span>
                    </div>
                    {echo.canDelete && (
                      <button
                        type="button"
                        onClick={() => void deleteEcho(echo.id)}
                        aria-label="Delete Echo"
                        className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    <RichText text={echo.body} onNavigate={onNavigate} />
                  </p>

                  {/* Live 2-option Poll */}
                  {echo.poll && (
                    <div className="space-y-1.5 pt-1">
                      {(['a', 'b'] as const).map((key) => {
                        const label = key === 'a' ? echo.poll!.optionA : echo.poll!.optionB;
                        const pct = key === 'a' ? pctA : pctB;
                        const voted = echo.poll!.myVote === key;
                        const hasVotedAny = echo.poll!.myVote !== null;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => void votePoll(echo.id, key)}
                            className={`relative w-full overflow-hidden rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold flex items-center justify-between gap-2 min-h-[40px] transition-colors ${
                              voted ? 'border-[var(--ng-brand-blue)]' : 'ng-border'
                            }`}
                          >
                            {hasVotedAny && (
                              <span
                                className="absolute inset-y-0 left-0 transition-all duration-300"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: voted ? 'rgba(91, 155, 255, 0.25)' : 'rgba(148, 163, 184, 0.14)',
                                }}
                              />
                            )}
                            <span className="relative z-10 truncate">{label}</span>
                            {hasVotedAny && (
                              <span className="relative z-10 font-mono-num shrink-0">
                                {pct}%
                              </span>
                            )}
                          </button>
                        );
                      })}
                      <p className="text-[11px] ng-muted font-mono-num px-1">
                        {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
                        {echo.poll.myVote ? ' · Tap an option to switch' : ' · Tap to vote'}
                      </p>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="pt-0.5 flex items-center gap-5">
                    <button
                      type="button"
                      onClick={() => void toggleLike(echo.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium min-h-[32px]"
                      style={{ color: echo.isLiked ? 'var(--ng-like)' : 'var(--ng-text-muted)' }}
                    >
                      <Heart className="w-4 h-4" fill={echo.isLiked ? 'currentColor' : 'none'} />
                      {!preferences.hideLikeCounts && (
                        <span className="font-mono-num">{formatCount(echo.likesCount)}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleReplies(echo.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium min-h-[32px]"
                      style={{ color: repliesOpen ? 'var(--ng-brand-blue)' : 'var(--ng-text-muted)' }}
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span className="font-mono-num">{formatCount(echo.repliesCount || 0)}</span>
                      <span>Reply</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void shareEcho(echo)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium min-h-[32px] ng-muted hover:opacity-80 ml-auto"
                    >
                      {copiedEchoId === echo.id ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-500" />
                          <span className="text-emerald-500 font-semibold">Copied</span>
                        </>
                      ) : (
                        <>
                          <Share2 className="w-4 h-4" />
                          <span>Share</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Quick Replies Thread */}
                  {repliesOpen && (
                    <div className="pt-2 space-y-2.5 border-t ng-border">
                      {loadingRepliesId === echo.id ? (
                        <p className="text-xs ng-muted py-1">Loading replies...</p>
                      ) : echoReplies.length === 0 ? (
                        <p className="text-xs ng-muted py-1">No replies yet. Be the first to reply!</p>
                      ) : (
                        <div className="space-y-2">
                          {echoReplies.map((reply) => (
                            <div key={reply.id} className="flex items-start gap-2.5 ng-surface-alt rounded-xl p-2.5">
                              <Avatar src={reply.author.avatarUrl} name={reply.author.displayName} size="xs" />
                              <div className="flex-1 min-w-0 space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1 text-xs min-w-0">
                                    <button
                                      type="button"
                                      onClick={() => onNavigate(`/profile/${encodeURIComponent(reply.author.username)}`)}
                                      className="font-semibold truncate hover:underline inline-flex items-center gap-1"
                                    >
                                      <span className="truncate">{reply.author.username}</span>
                                      {reply.author.hasBadge && <VerifiedBadge size="xs" />}
                                    </button>
                                    <span className="ng-muted font-mono-num shrink-0">
                                      · {formatRelativeTime(reply.createdAt)}
                                    </span>
                                  </div>
                                  {reply.canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => void deleteReply(echo.id, reply.id)}
                                      aria-label="Delete reply"
                                      className="p-1 ng-muted hover:opacity-100 shrink-0"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                                <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                                  <RichText text={reply.body} onNavigate={onNavigate} />
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <form onSubmit={(e) => void submitReply(e, echo.id)} className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={280}
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder={`Reply to @${echo.author.username}...`}
                          className="flex-1 px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none min-h-[38px]"
                          style={{ color: 'var(--ng-text)' }}
                        />
                        <button
                          type="submit"
                          disabled={!replyDraft.trim() || sendingReply}
                          aria-label="Send reply"
                          className="min-w-[38px] min-h-[38px] rounded-xl ng-btn-primary flex items-center justify-center disabled:opacity-45 shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
