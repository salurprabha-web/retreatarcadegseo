import { supabase } from '@/lib/supabase-client';

const OFFLINE = 'Could not reach the server. Your internet connection (or its DNS) dropped for a moment. Check the connection and press the button again. Nothing was lost.';

/** Calls one of the admin API routes as the signed-in admin. */
export async function adminApi(path: string, body?: any) {
  let token = '';
  try {
    const { data } = await supabase.auth.getSession();
    token = data.session?.access_token || '';
  } catch {
    throw new Error(OFFLINE);
  }
  if (!token) throw new Error('Your sign-in has expired or could not be refreshed (often a short internet drop). Reload the page; if it asks, sign in again.');

  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body || {}),
    });
  } catch {
    // the request never got an answer: for AI writing, the draft may still have been saved, so check the list before writing again
    throw new Error(OFFLINE + ' If you were writing with AI, reload the page first: the draft may already be saved.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = res.status === 504 ? 'The server took too long to answer (over a minute). Reload the page: the work may already be saved. If not, try again.' : json.error || `Request failed (${res.status})`;
    const e: any = new Error(msg);
    e.data = json;
    throw e;
  }
  return json;
}
