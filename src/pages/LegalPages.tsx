import { ArrowLeft, Mail, ShieldCheck, FileText, Info, ExternalLink } from 'lucide-react';
import { NanogramLogo } from '../components/NanogramLogo';

interface LegalPageProps {
  page: 'about' | 'privacy' | 'terms';
  onNavigate: (path: string) => void;
  isAuthenticated?: boolean;
}

const SUPPORT_EMAIL = 'arnoldkipruto193@gmail.com';

export function LegalPages({ page, onNavigate, isAuthenticated }: LegalPageProps) {
  const navTabs: Array<{ id: 'about' | 'privacy' | 'terms'; label: string; path: string; icon: typeof Info }> = [
    { id: 'about', label: 'About', path: '/about', icon: Info },
    { id: 'privacy', label: 'Privacy Policy', path: '/privacy', icon: ShieldCheck },
    { id: 'terms', label: 'Terms of Service', path: '/terms', icon: FileText },
  ];

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: 'var(--ng-bg)', color: 'var(--ng-text)' }}
    >
      {/* Top Bar */}
      <header
        className="sticky top-0 z-20 border-b backdrop-blur-md"
        style={{ backgroundColor: 'color-mix(in srgb, var(--ng-bg) 88%, transparent)', borderColor: 'var(--ng-border)' }}
      >
        <div className="max-w-3xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate(isAuthenticated ? '/' : '/login')}
              aria-label="Back"
              className="w-9 h-9 rounded-xl border ng-border flex items-center justify-center hover:bg-white/10 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate(isAuthenticated ? '/' : '/login')}
              className="flex items-center gap-2.5 shrink-0"
            >
              <NanogramLogo size={30} />
              <span className="font-display text-xl font-bold tracking-tight">Nanogram</span>
            </button>
          </div>
          {!isAuthenticated && (
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="px-4 py-1.5 rounded-xl text-xs font-semibold ng-btn-primary"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8 space-y-6">
        {/* Route Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = page === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigate(tab.path)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition-all shrink-0 ${
                  active ? 'ng-btn-primary border-transparent' : 'ng-surface ng-border ng-muted hover:opacity-90'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {page === 'about' && (
          <article className="ng-surface border ng-border rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="flex items-center gap-4">
              <NanogramLogo size={56} />
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">About Nanogram</h1>
                <p className="text-sm ng-muted">Modern social moments, Chronicles, Insights &amp; private chats.</p>
              </div>
            </div>

            <section className="space-y-2.5 text-sm leading-relaxed opacity-90">
              <p>
                <strong>Nanogram</strong> is a fast, modern social platform built for sharing everyday frames,
                24-hour interactive Chronicles, vertical Insights videos, Echoes discussions, Group chats, Pulse
                broadcast rooms, and disappearing Whisper direct messages.
              </p>
              <p>
                Designed with Obsidian Cobalt aesthetics and optional Smart Data-Saver mode, Nanogram runs smoothly
                across modern web browsers and mobile Android builds.
              </p>
            </section>

            <section className="rounded-2xl p-4 border ng-border ng-surface-alt space-y-2">
              <h2 className="text-sm font-bold">Support &amp; Contact</h2>
              <p className="text-xs ng-muted leading-relaxed">
                Need help with your account, verified badge request, copyright notice, or feedback? Reach us directly:
              </p>
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="inline-flex items-center gap-2 text-sm font-semibold hover:underline"
                style={{ color: 'var(--ng-cyan, #00D4FF)' }}
              >
                <Mail className="w-4 h-4" />
                <span>{SUPPORT_EMAIL}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </section>

            <section className="rounded-2xl p-4 border border-cyan-500/25 bg-cyan-500/[0.06] space-y-1.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                Independence &amp; Trademark Disclaimer
              </h2>
              <p className="text-xs leading-relaxed opacity-85">
                Nanogram is an independent software product created and operated independently. Nanogram is{' '}
                <strong>not affiliated with, endorsed by, sponsored by, or connected to Meta Platforms, Inc.,
                Instagram, or Facebook</strong>. All third-party product names, logos, and brands are property of
                their respective owners.
              </p>
            </section>

            <div className="flex flex-wrap gap-3 pt-2 border-t ng-border text-xs font-semibold">
              <button type="button" onClick={() => onNavigate('/privacy')} className="hover:underline" style={{ color: 'var(--ng-cyan, #00D4FF)' }}>
                Read Privacy Policy →
              </button>
              <button type="button" onClick={() => onNavigate('/terms')} className="hover:underline" style={{ color: 'var(--ng-cyan, #00D4FF)' }}>
                Read Terms of Service →
              </button>
            </div>
          </article>
        )}

        {page === 'privacy' && (
          <article className="ng-surface border ng-border rounded-3xl p-6 sm:p-8 space-y-5 text-sm leading-relaxed">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">Privacy Policy</h1>
              <p className="text-xs ng-muted mt-1">Last updated: January 2027 · Compliant with Kenya Data Protection Act, 2019</p>
            </div>

            <section className="space-y-2">
              <h2 className="text-base font-bold">1. Information We Collect</h2>
              <ul className="list-disc pl-5 space-y-1 text-sm opacity-90">
                <li><strong>Account details:</strong> username, display name, email address (used for OTP verification and account recovery), optional phone number, and profile photo.</li>
                <li><strong>User content:</strong> photos, videos, captions, Chronicles, Time-Capsule Chronicles, Insights, Echoes, comments, polls, and direct/group messages (Whisper DMs are automatically deleted shortly after viewing).</li>
                <li><strong>Device &amp; notification tokens:</strong> OneSignal / Web Push / Firebase push subscription tokens so we can deliver real-time alerts you opt into.</li>
                <li><strong>Usage signals:</strong> streak counters, XP totals, and optional location tags attached only when you explicitly tap Add Location.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold">2. Security &amp; Data Protection</h2>
              <p className="opacity-90">
                All traffic between your device and Nanogram is encrypted via <strong>Google Cloud HTTPS/TLS</strong>.
                Passwords are stored exclusively as salted cryptographic hashes (scrypt/bcrypt) — never in plain text.
                API credentials and signing keys remain strictly on the server.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold">3. No Selling of Personal Data</h2>
              <p className="opacity-90">
                Nanogram does <strong>not sell, rent, or trade</strong> your personal information to data brokers or
                third-party advertisers. Data is used strictly to operate, secure, and improve Nanogram features.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold">4. Your Rights &amp; Data Deletion (Kenya DPA, 2019)</h2>
              <p className="opacity-90">
                In accordance with the <strong>Data Protection Act, 2019 (Kenya)</strong>, you have the right to
                access, correct, export, or permanently delete your personal data. You can download a backup or
                manage privacy controls inside <strong>Settings</strong>, or email{' '}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold underline" style={{ color: 'var(--ng-cyan, #00D4FF)' }}>
                  {SUPPORT_EMAIL}
                </a>{' '}
                to request full account deletion.
              </p>
            </section>
          </article>
        )}

        {page === 'terms' && (
          <article className="ng-surface border ng-border rounded-3xl p-6 sm:p-8 space-y-5 text-sm leading-relaxed">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">Terms of Service</h1>
              <p className="text-xs ng-muted mt-1">Last updated: January 2027</p>
            </div>

            <section className="space-y-2">
              <h2 className="text-base font-bold">1. User Content &amp; License</h2>
              <p className="opacity-90">
                You retain full ownership of the photos, videos, text, and audio you upload to Nanogram. By posting,
                you grant Nanogram a non-exclusive, worldwide, royalty-free license to host, compress, watermark on
                download for attribution, and display that content solely to operate the service.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold">2. Community Rules</h2>
              <ul className="list-disc pl-5 space-y-1 opacity-90">
                <li>No spam, scams, fake payment proofs, or automated abuse.</li>
                <li>No harassment, hate speech, threats, or bullying.</li>
                <li>No impersonating other people, creators, or Nanogram staff.</li>
                <li>No illegal, sexually explicit, non-consensual, or harmful content.</li>
              </ul>
              <p className="text-xs ng-muted">Violations may result in content removal or permanent account suspension.</p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold">3. Copyright &amp; DMCA Takedown Policy</h2>
              <p className="opacity-90">
                If you believe content on Nanogram infringes your copyright or intellectual property rights, send a
                written takedown notice identifying the material and proof of ownership to{' '}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold underline" style={{ color: 'var(--ng-cyan, #00D4FF)' }}>
                  {SUPPORT_EMAIL}
                </a>
                . Valid requests are reviewed promptly and infringing material is removed.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold">4. Verified Badges &amp; Username Changes</h2>
              <p className="opacity-90">
                Verified badge subscriptions cost <strong>$1.00 USD</strong> (converted to your chosen local currency)
                for a 30-day cycle and are reviewed after payment proof submission. Usernames may be changed up to
                3 times per rolling 30-day window.
              </p>
            </section>
          </article>
        )}
      </main>

      <footer className="border-t ng-border py-5 px-4 text-center text-xs ng-muted">
        Nanogram · Support:{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:underline">
          {SUPPORT_EMAIL}
        </a>
      </footer>
    </div>
  );
}
