'use client';

import React, { useEffect, useState, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { exchangeGitHubCode, setStoredSession } from '../../../lib/api';
import { Loader2, AlertCircle } from 'lucide-react';

function CallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const executedRef = useRef(false);

  useEffect(() => {
    const oauthError = searchParams.get('error');
    const oauthErrorDesc = searchParams.get('error_description');
    if (oauthError) {
      setError(oauthErrorDesc || `GitHub authorization error: ${oauthError}`);
      return;
    }

    const code = searchParams.get('code');
    const state = searchParams.get('state');

    if (!code || !state) {
      setError('Invalid OAuth callback: missing authorization code or state');
      return;
    }

    if (executedRef.current) return;
    executedRef.current = true;

    exchangeGitHubCode(code, state)
      .then((data) => {
        if (data.user?.id && data.token) {
          setStoredSession(data.token, data.user);
        }
        router.replace('/');
      })
      .catch((err) => {
        console.error('OAuth callback error:', err);
        setError(err.message || 'Failed to complete GitHub sign-in');
      });
  }, [searchParams, router]);

  return (
    <div className="w-full max-w-sm bg-card border border-[#ededed]/[0.12] rounded-2xl p-6 text-center animate-modal-enter">
      {!error ? (
        <div className="space-y-4">
          <div className="w-10 h-10 rounded-lg bg-deep border border-[#ededed]/[0.08] mx-auto flex items-center justify-center text-ink-primary">
            <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.5} />
          </div>
          <h2 className="text-base font-medium text-ink-primary">
            Authenticating with GitHub
          </h2>
          <p className="text-xs text-ink-secondary">
            Verifying OAuth session and loading repositories
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="w-10 h-10 rounded-lg bg-deep border border-semantic-negative/30 mx-auto flex items-center justify-center text-semantic-negative">
            <AlertCircle className="w-5 h-5" strokeWidth={1.5} />
          </div>
          <h2 className="text-base font-medium text-ink-primary">
            Authentication failed
          </h2>
          <p className="text-xs text-ink-secondary">
            {error}
          </p>
          <button
            onClick={() => router.push('/')}
            className="h-9 px-4 text-xs font-medium rounded-lg bg-ink-primary text-canvas hover:bg-white transition-colors duration-150 ease-craft"
          >
            Return home
          </button>
        </div>
      )}
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <div className="min-h-screen bg-canvas text-ink-primary flex flex-col items-center justify-center p-4">
      <Suspense
        fallback={
          <div className="w-full max-w-sm bg-card border border-[#ededed]/[0.08] rounded-2xl p-6 text-center">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-ink-primary" strokeWidth={1.5} />
            <p className="text-xs text-ink-secondary mt-3">Loading authentication</p>
          </div>
        }
      >
        <CallbackContent />
      </Suspense>
    </div>
  );
}
