export interface InstagramProfile {
  followers: number | null;
  email: string | null;
  phone: string | null;
  externalUrl: string | null;
  bio: string | null;
  category: string | null;
  postsCount: number | null;
  /** ISO-дата последнего поста — живая ли компания. */
  lastPostAt: string | null;
  /** Подписи к последним постам (до 12, пустые пропущены). */
  captions: string[];
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function parseInstagramProfile(json: unknown): InstagramProfile | null {
  const user = (json as { data?: { user?: Record<string, unknown> | null } } | null)?.data?.user;
  if (!user || typeof user !== 'object') return null;
  const edge = (user.edge_followed_by as { count?: unknown } | undefined)?.count;
  const followers =
    typeof edge === 'number' ? edge : typeof user.follower_count === 'number' ? user.follower_count : null;
  type Node = { taken_at_timestamp?: unknown; edge_media_to_caption?: { edges?: { node?: { text?: unknown } }[] } };
  const media = user.edge_owner_to_timeline_media as { count?: unknown; edges?: { node?: Node }[] } | undefined;
  const nodes = (Array.isArray(media?.edges) ? media.edges : []).slice(0, 12).map((e) => e?.node ?? {});
  const times = nodes.map((n) => n.taken_at_timestamp).filter((t): t is number => typeof t === "number");
  const captions = nodes
    .map((n) => n.edge_media_to_caption?.edges?.[0]?.node?.text)
    .filter(isStr)
    .map((t) => t.replace(/\s+/g, " ").trim().slice(0, 300));
  const rawEmail = isStr(user.public_email) ? user.public_email : isStr(user.business_email) ? user.business_email : null;
  const rawPhone = isStr(user.public_phone_number)
    ? user.public_phone_number
    : isStr(user.business_phone_number)
      ? user.business_phone_number
      : null;
  return {
    followers,
    email: rawEmail ? rawEmail.trim().toLowerCase() : null,
    phone: rawPhone ? rawPhone.trim() : null,
    externalUrl: isStr(user.external_url) ? user.external_url.trim() : null,
    bio: isStr(user.biography) ? user.biography.trim() : null,
    category: isStr(user.category_name) ? user.category_name.trim() : null,
    postsCount: typeof media?.count === "number" ? media.count : null,
    lastPostAt: times.length ? new Date(Math.max(...times) * 1000).toISOString() : null,
    captions,
  };
}

/** Instagram компании одним текстом для ИИ-изучения. */
export function instagramText(p: InstagramProfile): string {
  const lines = [
    p.followers != null ? `Подписчиков: ${p.followers}` : "",
    p.category ? `Категория: ${p.category}` : "",
    p.bio ? `Описание профиля: ${p.bio}` : "",
    p.postsCount != null ? `Всего постов: ${p.postsCount}` : "",
    p.lastPostAt ? `Последний пост: ${p.lastPostAt.slice(0, 10)}` : "Постов нет",
    ...p.captions.map((c, i) => `Пост ${i + 1}: ${c}`),
  ];
  return lines.filter(Boolean).join("\n").slice(0, 4000);
}

export interface InstagramClientOptions {
  sessionId?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface InstagramClient {
  enrich(username: string): Promise<InstagramProfile | null | 'blocked'>;
  isBlocked(): boolean;
  /** Есть ли сессия: без неё enrich всегда отдаёт null и ничего не проверяет. */
  isEnabled(): boolean;
}

const MAX_BODY = 2 * 1024 * 1024;

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    chunks.push(value);
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Error('ответ слишком большой');
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Один клиент на один поиск: состояние «заблокировано» живёт в нём, а не глобально. */
export function createInstagramClient(opts: InstagramClientOptions = {}): InstagramClient {
  const sessionId = opts.sessionId ?? process.env.IG_SESSIONID ?? '';
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  let blocked = false;
  let calls = 0;

  return {
    isBlocked: () => blocked,
    isEnabled: () => sessionId.trim().length > 0,
    async enrich(username) {
      if (!sessionId.trim()) return null;
      if (blocked) return 'blocked';
      if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) return null;
      if (calls++ > 0) await sleep(3000 + Math.floor(random() * 3000));
      let res: Response;
      try {
        res = await doFetch(
          `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
          {
            redirect: 'manual',
            signal: AbortSignal.timeout(10_000),
            headers: {
              cookie: `sessionid=${sessionId.trim()}`,
              'x-ig-app-id': '936619743392459',
              'user-agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              accept: '*/*',
            },
          },
        );
      } catch {
        return null;
      }
      const loc = res.headers.get('location') ?? '';
      const redirected = res.status >= 300 && res.status < 400;
      if (res.status === 401 || res.status === 403 || res.status === 429 || (redirected && (loc === '' || /login|challenge|checkpoint/i.test(loc)))) {
        blocked = true;
        return 'blocked';
      }
      if (!res.ok) return null;
      let text: string;
      try {
        text = await readCapped(res, MAX_BODY);
      } catch {
        return null;
      }
      if (/checkpoint_required|login_required|challenge_required/.test(text)) {
        blocked = true;
        return 'blocked';
      }
      try {
        return parseInstagramProfile(JSON.parse(text));
      } catch {
        return null;
      }
    },
  };
}
