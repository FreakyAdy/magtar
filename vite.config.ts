import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { lookup } from "node:dns/promises";
import { closeSync, chmodSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP, createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import type { Plugin, WebSocketClient } from "vite";

const MAGTAR_USER_AGENT = "Magtar/0.1";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_SOURCE_ITEMS = 15;
const MAX_URL_BYTES = 100 * 1024;
const MAX_JSON_BODY_BYTES = 256 * 1024;

function openCodeAcpDevBridge(): Plugin {
  let child: ChildProcessWithoutNullStreams | undefined;
  let workspace = "";
  let stdoutBuffer = "";
  let activeClient: WebSocketClient | undefined;
  const trustedClients = new WeakSet<object>();

  const publish = (event: string, data: unknown) => {
    activeClient?.send(event, data);
  };

  const stop = () => {
    const current = child;
    child = undefined;
    activeClient = undefined;
    stdoutBuffer = "";
    if (!current) return;
    current.stdin.end();
    if (process.platform === "win32" && current.pid) {
      const killer = spawn("taskkill", ["/PID", String(current.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.unref();
    } else {
      current.kill();
    }
  };

  return {
    name: "magtar-opencode-acp-dev-bridge",
    configureServer(viteServer) {
      viteServer.ws.on("connection", (socket, request) => {
        if (!isSameOriginLoopbackRequest(request.headers, { requireOrigin: true })) {
          socket.close(1008, "Magtar ACP bridge accepts same-origin loopback clients only.");
          return;
        }
        trustedClients.add(socket);
        socket.on("close", () => {
          if (activeClient?.socket === socket) stop();
        });
      });

      viteServer.ws.on("magtar:opencode-start", ({ requestId }: { requestId: string }, client) => {
        if (!isTrustedClient(trustedClients, client)) return;
        const activeSocket = activeClient?.socket as { readyState?: number } | undefined;
        if (activeClient && activeSocket && typeof activeSocket.readyState === "number" && activeSocket.readyState !== 1) {
          stop();
        }
        if (child && child.exitCode === null) {
          if (activeClient && activeClient.socket !== client.socket) {
            const previousClient = activeClient;
            stop();
            previousClient.send("magtar:opencode-exit", { code: 0 });
          } else {
            activeClient = client;
            client.send("magtar:opencode-started", { requestId, workspace });
            return;
          }
        }

        activeClient = client;
        workspace = getOpenCodeWorkspace();
        void buildOpenCodeChildEnv().then((childEnv) => {
          if (activeClient?.socket !== client.socket) return;
          if (child && child.exitCode === null) return;
          const isWindows = process.platform === "win32";
          child = isWindows
            ? spawn("cmd.exe", ["/d", "/s", "/c", "opencode acp"], {
                cwd: workspace,
                env: childEnv,
                stdio: "pipe",
                windowsHide: true,
              })
            : spawn("opencode", ["acp"], { cwd: workspace, env: childEnv, stdio: "pipe" });

          const started = child;
          stdoutBuffer = "";
          started.stdout.on("data", (chunk: Buffer) => {
            stdoutBuffer += chunk.toString("utf8");
            let newlineIndex = stdoutBuffer.indexOf("\n");
            while (newlineIndex >= 0) {
              const line = stdoutBuffer.slice(0, newlineIndex).trim();
              stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
              if (line) publish("magtar:opencode-line", { line });
              newlineIndex = stdoutBuffer.indexOf("\n");
            }
          });
          let stderrBuffer = "";
          started.stderr.on("data", (chunk: Buffer) => {
            // Keep the pipe drained and capture short startup diagnostics if it exits immediately.
            if (stderrBuffer.length < 400) {
              stderrBuffer += chunk.toString("utf8");
            }
          });
          started.on("error", () => {
            publish("magtar:opencode-error", { requestId, message: "Could not start OpenCode ACP. Check that opencode is installed and on PATH." });
            if (child === started) child = undefined;
            if (activeClient === client) activeClient = undefined;
          });
          started.on("exit", (code) => {
            if (child === started) child = undefined;
            if (activeClient === client) {
              if (code && code !== 0) {
                const rawError = stderrBuffer.trim();
                const missingCli = code === 9009 || /is not recognized|not found|enoent/i.test(rawError);
                const message = missingCli
                  ? 'OpenCode CLI was not found on PATH. Install OpenCode (https://opencode.ai) and sign in with "opencode auth login", or configure a local/API model in Settings.'
                  : rawError.split(/\r?\n/)[0];
                if (message) {
                  publish("magtar:opencode-error", { requestId, message });
                }
              }
              publish("magtar:opencode-exit", { code });
              activeClient = undefined;
            }
            stdoutBuffer = "";
          });
          setTimeout(() => {
            if (child === started && started.exitCode === null && started.pid) {
              if (activeClient === client) client.send("magtar:opencode-started", { requestId, workspace });
            }
          }, 120);
        });
      });

      viteServer.ws.on("magtar:opencode-write", ({ payload }: { payload: unknown }, client) => {
        if (!isTrustedClient(trustedClients, client)) return;
        if (activeClient?.socket === client.socket && child && child.exitCode === null) child.stdin.write(`${JSON.stringify(payload)}\n`);
      });

      viteServer.ws.on("magtar:opencode-stop", (_payload: unknown, client) => {
        if (isTrustedClient(trustedClients, client) && activeClient?.socket === client.socket) stop();
      });
      viteServer.httpServer?.once("close", stop);
    },
  };
}

function magtarDevRuntimeBridge(): Plugin {
  return {
    name: "magtar-dev-runtime-bridge",
    configureServer(viteServer) {
      viteServer.middlewares.use(async (req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        if (!pathname.startsWith("/__magtar/")) {
          next();
          return;
        }

        if (!isSameOriginLoopbackRequest(req.headers)) {
          sendJson(res, 403, { error: "Magtar dev bridge accepts same-origin loopback requests only." });
          return;
        }

        const method = (req.method ?? "GET").toUpperCase();
        try {
          if (method === "POST" && pathname === "/__magtar/fetch-sources") {
            const body = await readJsonBody(req);
            await handleFetchSources(body, res);
            return;
          }
          if (method === "GET" && pathname === "/__magtar/credentials/status") {
            sendJson(res, 200, { available: true, configured: Boolean(readDevApiKey()) });
            return;
          }
          if (method === "POST" && pathname === "/__magtar/credentials") {
            const body = await readJsonBody(req);
            const rawKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
            if (!rawKey) {
              sendJson(res, 400, { error: "Enter an API key before saving it." });
              return;
            }
            writeDevApiKey(rawKey);
            sendJson(res, 200, { ok: true });
            return;
          }
          if (method === "DELETE" && pathname === "/__magtar/credentials") {
            deleteDevApiKey();
            sendJson(res, 200, { ok: true });
            return;
          }
          if (method === "POST" && pathname === "/__magtar/openai-completion") {
            const body = await readJsonBody(req);
            await handleOpenAICompletionProxy(body, res);
            return;
          }
          if (method === "GET" && pathname === "/__magtar/opencode-session-error") {
            const requestUrl = new URL(req.url ?? pathname, "http://127.0.0.1");
            const sessionId = (requestUrl.searchParams.get("sessionId") ?? "").trim();
            const message = readRecentOpenCodeSessionError(sessionId);
            sendJson(res, 200, message ? { found: true, message } : { found: false });
            return;
          }

          sendJson(res, 404, { error: "Unknown Magtar dev endpoint." });
        } catch (error) {
          const message = error instanceof HttpRequestError ? error.message : safeErrorMessage(error);
          const status = error instanceof HttpRequestError ? error.status : 500;
          sendJson(res, status, { error: message });
        }
      });
    },
  };
}

class HttpRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type SourceType = "auto" | "opportunities" | "papers" | "repos" | "news" | "url";

interface FetchedSourceItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  sourceName: string;
  publishedAt?: string;
  tags?: string[];
  location?: string;
}

const VALID_SOURCE_TYPES = new Set<SourceType>(["auto", "opportunities", "papers", "repos", "news", "url"]);
const STOP_WORDS = new Set([
  "a", "an", "and", "arxiv", "best", "brief", "build", "by", "create", "daily", "digest",
  "find", "for", "from", "get", "github", "how", "in", "into", "key", "latest", "list",
  "me", "near", "new", "of", "on", "papers", "prepare", "recent", "report", "repos",
  "research", "search", "show", "structured", "summarize", "summary", "system", "that",
  "the", "this", "to", "top", "track", "with", "workflow",
]);

async function handleFetchSources(body: Record<string, unknown>, res: ServerResponse): Promise<void> {
  const query = typeof body.query === "string" ? body.query.trim() : "";
  const sourceType = typeof body.sourceType === "string" ? body.sourceType : "auto";
  if (!VALID_SOURCE_TYPES.has(sourceType as SourceType)) {
    sendJson(res, 400, { error: "Unsupported sourceType." });
    return;
  }

  const typedSource = sourceType as SourceType;
  const rawLimit = typeof body.limit === "number" && Number.isFinite(body.limit) ? Math.floor(body.limit) : MAX_SOURCE_ITEMS;
  const limit = Math.max(1, Math.min(MAX_SOURCE_ITEMS, rawLimit));
  const fetchedAt = new Date().toISOString();

  if (typedSource === "url") {
    const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
    if (!rawUrl) {
      sendJson(res, 400, { error: "Provide an HTTPS URL when sourceType is 'url'." });
      return;
    }
    try {
      const item = await fetchPublicUrlItem(rawUrl);
      sendJson(res, 200, { items: [item], fetchedAt, warnings: [] });
    } catch (error) {
      const message = safeErrorMessage(error);
      const status = error instanceof HttpRequestError ? error.status : 502;
      sendJson(res, status, { error: message, items: [], fetchedAt, warnings: [message] });
    }
    return;
  }

  if (!query) {
    sendJson(res, 400, { error: "Provide a search query." });
    return;
  }

  const feeds = selectFeeds(typedSource, query);
  const settled = await Promise.allSettled(feeds.map((feed) => feed.run(query)));
  const buckets: FetchedSourceItem[][] = [];
  const warnings: string[] = [];
  let succeededCount = 0;

  settled.forEach((result, index) => {
    if (result.status === "fulfilled") {
      succeededCount += 1;
      buckets.push(result.value);
    } else {
      warnings.push(`${feeds[index].label} failed: ${safeErrorMessage(result.reason)}`);
    }
  });

  if (succeededCount === 0) {
    sendJson(res, 502, {
      error: warnings.join(" ") || "All upstream public feeds failed.",
      items: [],
      fetchedAt,
      warnings,
    });
    return;
  }

  const items = interleaveAndDeduplicate(buckets, limit);
  sendJson(res, 200, { items, fetchedAt, warnings });
}

interface FeedRunner {
  label: string;
  run: (query: string) => Promise<FetchedSourceItem[]>;
}

function selectFeeds(sourceType: Exclude<SourceType, "url">, query: string): FeedRunner[] {
  const feeds: FeedRunner[] = [];
  const wantOpportunities = sourceType === "opportunities" ||
    (sourceType === "auto" && /\b(internships?|jobs?|remote|hackathons?|fellowships?)\b/i.test(query));
  const wantPapers = sourceType === "papers" ||
    (sourceType === "auto" && /\b(papers?|research|arxiv|ai|ml)\b/i.test(query));
  const wantRepos = sourceType === "repos" ||
    (sourceType === "auto" && /\b(github|repos?|repositories|code|projects?)\b/i.test(query));
  const wantNews = sourceType === "news" ||
    (sourceType === "auto" && !wantOpportunities && !wantPapers && !wantRepos);

  if (wantOpportunities) {
    feeds.push({ label: "Remotive", run: fetchRemotiveJobs });
    feeds.push({ label: "Arbeitnow", run: fetchArbeitnowJobs });
  }
  if (wantPapers) {
    feeds.push({ label: "arXiv", run: fetchArxivPapers });
  }
  if (wantRepos) {
    feeds.push({ label: "GitHub", run: fetchGitHubRepos });
  }
  if (wantNews) {
    feeds.push({ label: "Hacker News", run: fetchHackerNews });
  }
  return feeds;
}

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": MAGTAR_USER_AGENT,
      Accept: "application/json",
      ...headers,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return await response.json() as T;
}

async function fetchRemotiveJobs(query: string): Promise<FetchedSourceItem[]> {
  interface RemotiveJob {
    id?: number | string;
    url?: string;
    title?: string;
    company_name?: string;
    category?: string;
    tags?: string[];
    job_type?: string;
    publication_date?: string;
    candidate_required_location?: string;
    description?: string;
  }
  const data = await fetchJsonWithTimeout<{ jobs?: RemotiveJob[] }>(
    `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(query)}`,
  );
  const jobs = Array.isArray(data.jobs) ? data.jobs.slice(0, 8) : [];
  return jobs
    .filter((job) => job.title && job.url)
    .map((job, idx) => {
      const company = job.company_name?.trim() || "Unknown company";
      const excerpt = stripHtml(job.description ?? "").slice(0, 260);
      return {
        id: `remotive:${job.id ?? idx}`,
        title: `${job.title!.trim()} — ${company}`,
        summary: excerpt || [job.category, job.job_type].filter(Boolean).join(" · ") || "Remote opportunity",
        url: job.url!,
        sourceName: "Remotive",
        publishedAt: job.publication_date,
        tags: [job.category, job.job_type, ...(job.tags ?? [])].filter((t): t is string => Boolean(t?.trim())).slice(0, 5),
        location: job.candidate_required_location?.trim() || "Remote",
      };
    });
}

async function fetchArbeitnowJobs(query: string): Promise<FetchedSourceItem[]> {
  interface ArbeitnowJob {
    slug?: string;
    company_name?: string;
    title?: string;
    description?: string;
    remote?: boolean;
    url?: string;
    tags?: string[];
    job_types?: string[];
    location?: string;
    created_at?: number | string;
  }
  const data = await fetchJsonWithTimeout<{ data?: ArbeitnowJob[] }>("https://www.arbeitnow.com/api/job-board-api");
  const list = Array.isArray(data.data) ? data.data : [];
  const keywords = extractQueryKeywords(query);

  const scored = list
    .filter((job) => job.title && job.url)
    .map((job) => {
      if (keywords.length === 0) return { job, score: 1 };
      const head = `${job.title ?? ""} ${job.company_name ?? ""} ${(job.tags ?? []).join(" ")} ${(job.job_types ?? []).join(" ")} ${job.location ?? ""}`.toLowerCase();
      const body = stripHtml(job.description ?? "").toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (head.includes(kw)) score += 3;
        else if (body.includes(kw)) score += 1;
      }
      return { job, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  return scored.map(({ job }, idx) => {
    const company = job.company_name?.trim() || "Unknown company";
    const publishedAt = typeof job.created_at === "number"
      ? new Date(job.created_at * 1000).toISOString()
      : typeof job.created_at === "string"
        ? job.created_at
        : undefined;
    const excerpt = stripHtml(job.description ?? "").slice(0, 260);
    return {
      id: `arbeitnow:${job.slug ?? idx}`,
      title: `${job.title!.trim()} — ${company}`,
      summary: excerpt || "Job listing",
      url: job.url!,
      sourceName: "Arbeitnow",
      publishedAt,
      tags: [...(job.job_types ?? []), ...(job.tags ?? [])].filter((t) => Boolean(t?.trim())).slice(0, 5),
      location: job.location?.trim() || (job.remote ? "Remote" : undefined),
    };
  });
}

async function fetchArxivPapers(query: string): Promise<FetchedSourceItem[]> {
  const keywords = extractQueryKeywords(query).slice(0, 4);
  const searchExpr = keywords.length
    ? keywords.map((kw) => `all:${encodeURIComponent(kw)}`).join("+AND+")
    : `all:${encodeURIComponent(query)}`;
  const url = `https://export.arxiv.org/api/query?search_query=${searchExpr}&sortBy=submittedDate&sortOrder=descending&start=0&max_results=8`;
  const response = await fetch(
    url,
    {
      headers: {
        "User-Agent": MAGTAR_USER_AGENT,
        Accept: "application/atom+xml, application/xml, text/xml",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const xml = await response.text();
  let parsed = parseArxivAtom(xml);
  if (parsed.length === 0 && keywords.length > 2) {
    const broaderExpr = keywords.slice(0, 2).map((kw) => `all:${encodeURIComponent(kw)}`).join("+AND+");
    const retry = await fetch(
      `https://export.arxiv.org/api/query?search_query=${broaderExpr}&sortBy=submittedDate&sortOrder=descending&start=0&max_results=8`,
      {
        headers: {
          "User-Agent": MAGTAR_USER_AGENT,
          Accept: "application/atom+xml, application/xml, text/xml",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
    );
    if (retry.ok) parsed = parseArxivAtom(await retry.text());
  }
  return parsed;
}

function parseArxivAtom(xml: string): FetchedSourceItem[] {
  const items: FetchedSourceItem[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const idText = extractXmlTag(block, "id");
    const title = collapseWhitespace(decodeXmlEntities(stripXmlTags(extractXmlTag(block, "title"))));
    const summary = collapseWhitespace(decodeXmlEntities(stripXmlTags(extractXmlTag(block, "summary")))).slice(0, 360);
    const publishedAt = extractXmlTag(block, "published").trim() || undefined;
    const altLink = extractArxivAlternateLink(block) || idText.trim();
    const categories = extractAttributeValues(block, "category", "term").slice(0, 5);

    if (!title || !altLink) continue;
    items.push({
      id: `arxiv:${idText.trim() || items.length}`,
      title,
      summary: summary || "arXiv preprint",
      url: altLink,
      sourceName: "arXiv",
      publishedAt,
      tags: categories.length ? categories : undefined,
    });
  }
  return items;
}

async function fetchGitHubRepos(query: string): Promise<FetchedSourceItem[]> {
  interface GitHubRepo {
    id?: number;
    full_name?: string;
    name?: string;
    html_url?: string;
    description?: string | null;
    stargazers_count?: number;
    language?: string | null;
    topics?: string[];
    updated_at?: string;
    pushed_at?: string;
  }
  const data = await fetchJsonWithTimeout<{ items?: GitHubRepo[] }>(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&per_page=8`,
    { Accept: "application/vnd.github+json" },
  );
  const repos = Array.isArray(data.items) ? data.items : [];
  return repos
    .filter((repo) => (repo.full_name || repo.name) && repo.html_url)
    .map((repo, idx) => {
      const stars = typeof repo.stargazers_count === "number"
        ? ` (${repo.stargazers_count.toLocaleString()} stars)`
        : "";
      const tags = [repo.language, ...(repo.topics ?? [])]
        .filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
        .slice(0, 5);
      return {
        id: `github:${repo.id ?? idx}`,
        title: (repo.full_name || repo.name)!.trim(),
        summary: `${repo.description?.trim() || "GitHub repository"}${stars}`,
        url: repo.html_url!,
        sourceName: "GitHub",
        publishedAt: repo.updated_at || repo.pushed_at,
        tags: tags.length ? tags : undefined,
      };
    });
}

async function fetchHackerNews(query: string): Promise<FetchedSourceItem[]> {
  interface HnHit {
    objectID?: string;
    title?: string | null;
    story_title?: string | null;
    url?: string | null;
    story_url?: string | null;
    author?: string;
    created_at?: string;
    points?: number | null;
    num_comments?: number | null;
  }
  const data = await fetchJsonWithTimeout<{ hits?: HnHit[] }>(
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=8`,
  );
  const hits = Array.isArray(data.hits) ? data.hits : [];
  return hits
    .filter((hit) => Boolean((hit.title || hit.story_title)?.trim()))
    .map((hit, idx) => {
      const title = (hit.title || hit.story_title)!.trim();
      const id = hit.objectID ?? String(idx);
      const url = (hit.url || hit.story_url)?.trim() || `https://news.ycombinator.com/item?id=${id}`;
      const meta = [
        typeof hit.points === "number" ? `${hit.points} points` : undefined,
        typeof hit.num_comments === "number" ? `${hit.num_comments} comments` : undefined,
        hit.author ? `by ${hit.author}` : undefined,
      ].filter(Boolean).join(" · ");
      return {
        id: `hn:${id}`,
        title,
        summary: meta || "Hacker News discussion",
        url,
        sourceName: "Hacker News",
        publishedAt: hit.created_at,
      };
    });
}

async function fetchPublicUrlItem(rawUrl: string): Promise<FetchedSourceItem> {
  let currentUrl = rawUrl;
  let response: Response | undefined;
  for (let hop = 0; hop <= 3; hop += 1) {
    const validated = await validatePublicHttpsUrl(currentUrl);
    response = await fetch(validated.toString(), {
      headers: {
        "User-Agent": MAGTAR_USER_AGENT,
        Accept: "text/html, application/xhtml+xml, text/plain, application/json;q=0.9",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === 3) {
        throw new HttpRequestError(400, "Too many redirects while fetching URL.");
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }
    break;
  }

  if (!response || !response.ok) {
    throw new HttpRequestError(502, `URL returned HTTP ${response?.status ?? 502}.`);
  }

  const finalUrl = new URL(currentUrl);
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  const text = await readResponseTextCapped(response, MAX_URL_BYTES);
  const isHtml = contentType.includes("html") || /<!doctype html|<html\b/i.test(text);

  let title = finalUrl.hostname;
  let summary = "";
  if (isHtml) {
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text);
    if (titleMatch?.[1]) {
      const decoded = collapseWhitespace(decodeXmlEntities(stripXmlTags(titleMatch[1])));
      if (decoded) title = decoded;
    }
    summary = stripHtml(text).slice(0, 500);
  } else {
    summary = collapseWhitespace(text).slice(0, 500);
  }

  return {
    id: `url:${finalUrl.toString()}`,
    title,
    summary: summary || `Fetched content from ${finalUrl.hostname}`,
    url: finalUrl.toString(),
    sourceName: finalUrl.hostname,
  };
}

async function validatePublicHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpRequestError(400, "Enter a valid public https:// URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new HttpRequestError(400, "Only https:// URLs are allowed.");
  }
  if (parsed.username || parsed.password) {
    throw new HttpRequestError(400, "URLs cannot include embedded credentials.");
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost" || /\.(localhost|local|internal|arpa)$/i.test(hostname)) {
    throw new HttpRequestError(400, "Private or loopback hostnames are not allowed.");
  }
  if (isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new HttpRequestError(400, "Private, loopback, or link-local IP addresses are not allowed.");
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw new HttpRequestError(400, `Could not resolve hostname: ${hostname}.`);
  }
  if (!addresses.length || addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new HttpRequestError(400, "URL resolves to a private, loopback, or link-local address.");
  }
  return parsed;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.split("%")[0].toLowerCase();
  const kind = isIP(ip);
  if (kind === 4) return isPrivateOrReservedIpv4(ip);
  if (kind === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // multicast + reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  if (ip === "::" || ip === "::1") return true;
  const mappedV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mappedV4) return isPrivateOrReservedIpv4(mappedV4[1]);

  const hextets = expandIpv6(ip);
  if (!hextets) return true;
  if (hextets.slice(0, 7).every((h) => h === 0) && (hextets[7] === 0 || hextets[7] === 1)) return true;
  if (hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0xffff) {
    const hi = hextets[6];
    const lo = hextets[7];
    return isPrivateOrReservedIpv4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
  }
  const first = hextets[0];
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (first === 0x0100 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0) return true; // 100::/64 discard
  if (first === 0x2001 && hextets[1] === 0x0db8) return true; // 2001:db8::/32 documentation
  return false;
}

function expandIpv6(ip: string): number[] | undefined {
  const halves = ip.split("::");
  if (halves.length > 2) return undefined;
  const parsePart = (part: string) => (part ? part.split(":").map((h) => Number.parseInt(h, 16)) : []);
  const left = parsePart(halves[0]);
  const right = halves.length === 2 ? parsePart(halves[1]) : [];
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return undefined;
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return undefined;
  if (halves.length === 2 && missing < 1) return undefined;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

async function readResponseTextCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") > maxBytes ? Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8") : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const remaining = maxBytes - total;
    chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
    total += Math.min(value.byteLength, remaining);
    if (total >= maxBytes) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

function interleaveAndDeduplicate(buckets: FetchedSourceItem[][], limit: number): FetchedSourceItem[] {
  const results: FetchedSourceItem[] = [];
  const seenUrls = new Set<string>();
  let index = 0;
  while (results.length < limit) {
    let addedInRound = false;
    for (const bucket of buckets) {
      if (index < bucket.length) {
        const item = bucket[index];
        const key = item.url.trim().toLowerCase();
        if (!seenUrls.has(key)) {
          seenUrls.add(key);
          results.push(item);
          if (results.length >= limit) break;
        }
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    index += 1;
  }
  return results;
}

function extractQueryKeywords(query: string): string[] {
  const tokens = query.toLowerCase().match(/[a-z0-9+#.-]{2,}/g) ?? [];
  return Array.from(new Set(tokens.filter((token) => !STOP_WORDS.has(token))));
}

function extractXmlTag(block: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(block);
  return match?.[1] ?? "";
}

function extractArxivAlternateLink(block: string): string {
  const linkTags = block.match(/<link\b[^>]*\/?>/gi) ?? [];
  let fallback = "";
  for (const tag of linkTags) {
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
    if (!href) continue;
    const rel = /\brel=["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
    const type = /\btype=["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
    if (rel === "alternate" || type === "text/html") return decodeXmlEntities(href);
    if (!fallback) fallback = decodeXmlEntities(href);
  }
  return fallback;
}

function extractAttributeValues(block: string, tag: string, attr: string): string[] {
  const matches = block.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) ?? [];
  const values: string[] = [];
  for (const entry of matches) {
    const value = new RegExp(`\\b${attr}=["']([^"']+)["']`, "i").exec(entry)?.[1];
    if (value) values.push(decodeXmlEntities(value));
  }
  return values;
}

function stripHtml(html: string): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return collapseWhitespace(decodeXmlEntities(cleaned));
}

function stripXmlTags(text: string): string {
  return text.replace(/<[^>]+>/g, " ");
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function getSecretFilePath(): string {
  return join(getMagtarDevDir(), "secret.json");
}

function readDevApiKey(): string | undefined {
  const filePath = getSecretFilePath();
  if (!existsSync(filePath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { apiKey?: unknown };
    return typeof parsed.apiKey === "string" && parsed.apiKey.trim() ? parsed.apiKey.trim() : undefined;
  } catch {
    return undefined;
  }
}

function writeDevApiKey(apiKey: string): void {
  const filePath = getSecretFilePath();
  writeFileSync(filePath, JSON.stringify({ apiKey }), { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows ACLs do not support full POSIX chmod bits.
  }
}

function deleteDevApiKey(): void {
  rmSync(getSecretFilePath(), { force: true });
}

async function handleOpenAICompletionProxy(body: Record<string, unknown>, res: ServerResponse): Promise<void> {
  const rawEndpoint = typeof body.endpoint === "string" ? body.endpoint : "";
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const jsonMode = body.jsonMode === true;

  const { endpoint, isRemoteHttps } = validateProxyEndpoint(rawEndpoint);
  if (!model) {
    sendJson(res, 400, { error: "Choose a model name in Settings first." });
    return;
  }
  const validMessages = messages.every((item) => {
    if (!item || typeof item !== "object") return false;
    const msg = item as { role?: unknown; content?: unknown };
    return (msg.role === "system" || msg.role === "user" || msg.role === "assistant")
      && typeof msg.content === "string"
      && Boolean(msg.content.trim());
  });
  if (!messages.length || !validMessages) {
    sendJson(res, 400, { error: "The model request needs at least one non-empty message." });
    return;
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (isRemoteHttps) {
    const savedKey = readDevApiKey();
    if (savedKey) {
      headers.Authorization = `Bearer ${savedKey}`;
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${endpoint}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    sendJson(res, 502, { error: `Could not reach model endpoint: ${safeErrorMessage(error)}` });
    return;
  }

  if (!upstream.ok) {
    let detail = `Model endpoint returned HTTP ${upstream.status}.`;
    try {
      const errBody = await upstream.json() as { error?: { message?: unknown } | unknown };
      const errMessage = typeof errBody.error === "object" && errBody.error !== null && "message" in errBody.error
        ? (errBody.error as { message?: unknown }).message
        : undefined;
      if (typeof errMessage === "string" && errMessage.trim()) {
        detail = errMessage.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]").trim();
      }
    } catch {
      // Keep status-based fallback message.
    }
    const status = upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502;
    sendJson(res, status, { error: detail });
    return;
  }

  const result = await upstream.json() as { choices?: Array<{ message?: { content?: unknown } }> };
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    sendJson(res, 502, { error: "The model returned no text." });
    return;
  }
  sendJson(res, 200, { content: content.trim() });
}

function validateProxyEndpoint(rawEndpoint: string): { endpoint: string; isRemoteHttps: boolean } {
  const endpoint = rawEndpoint.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new HttpRequestError(400, "Enter a full model endpoint URL, such as http://127.0.0.1:11434/v1.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new HttpRequestError(400, "The model endpoint cannot include embedded credentials, a query string, or a fragment.");
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLoopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new HttpRequestError(400, "Use HTTPS for remote providers. HTTP is allowed only for a local model on this computer.");
  }
  if (parsed.pathname.endsWith("/chat/completions")) {
    throw new HttpRequestError(400, "Enter the API base URL ending in /v1, not the /chat/completions path.");
  }
  return { endpoint, isRemoteHttps: parsed.protocol === "https:" && !isLoopback };
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buffer.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new HttpRequestError(413, "Request body is too large.");
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpRequestError(400, "Request body must be a JSON object.");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpRequestError) throw error;
    throw new HttpRequestError(400, "Request body is not valid JSON.");
  }
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "Request failed.");
  return message.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

function isSameOriginLoopbackRequest(
  headers: { host?: string; origin?: string; "sec-fetch-site"?: string | string[] },
  options: { requireOrigin?: boolean } = {},
): boolean {
  const host = headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$|^\[::1\](:\d+)?$/i.test(host)) return false;

  const secFetchSite = headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.toLowerCase() === "cross-site") return false;
  if (Array.isArray(secFetchSite) && secFetchSite.some((v) => v.toLowerCase() === "cross-site")) return false;

  const origin = headers.origin;
  if (!origin) return !options.requireOrigin;

  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:" && parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function isTrustedClient(clients: WeakSet<object>, client: { socket?: object }): boolean {
  return Boolean(client.socket && clients.has(client.socket));
}

function getMagtarDevDir(): string {
  const dataRoot = process.env.LOCALAPPDATA ?? (
    process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support")
      : process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share")
  );
  const devDir = join(dataRoot, "Magtar", "dev");
  mkdirSync(devDir, { recursive: true });
  return devDir;
}

function readRecentOpenCodeSessionError(sessionId: string): string | null {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(sessionId)) return null;
  const xdgData = process.env.XDG_DATA_HOME?.trim();
  const candidates = [
    ...(xdgData ? [join(xdgData, "opencode", "log", "opencode.log")] : []),
    join(homedir(), ".local", "share", "opencode", "log", "opencode.log"),
  ];
  const logPath = candidates.find((candidate) => existsSync(candidate));
  if (!logPath) return null;

  let fd: number | undefined;
  try {
    const size = statSync(logPath).size;
    if (!size) return null;
    const readBytes = Math.min(size, 32 * 1024);
    const buffer = Buffer.alloc(readBytes);
    fd = openSync(logPath, "r");
    readSync(fd, buffer, 0, readBytes, size - readBytes);
    const lines = buffer.toString("utf8").split(/\r?\n/);
    const sessionNeedle = `session.id=${sessionId}`;
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index];
      if (!line.includes("level=ERROR") || !line.includes(sessionNeedle)) continue;
      const errMatch = line.match(/error\.error="([^"]+)"/) ?? line.match(/message="([^"]+)"/);
      if (errMatch?.[1]?.trim()) {
        return errMatch[1].trim();
      }
      return "OpenCode reported a model stream error for this session.";
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function getOpenCodeWorkspace(): string {
  const workspace = join(getMagtarDevDir(), "acp-workspace");
  mkdirSync(workspace, { recursive: true });
  return workspace;
}

async function buildOpenCodeChildEnv(): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const proxyKeys = ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"];
  for (const key of proxyKeys) {
    const raw = env[key];
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
      if (host === "127.0.0.1" || host === "localhost" || host === "::1") {
        const port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
        const alive = await checkTcpPortOpen(host, port, 300);
        if (!alive) delete env[key];
      }
    } catch {
      // Leave non-URL proxy values untouched.
    }
  }
  const existingNoProxy = (env.NO_PROXY ?? env.no_proxy ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const merged = Array.from(new Set([...existingNoProxy, "127.0.0.1", "localhost", "::1"])).join(",");
  env.NO_PROXY = merged;
  env.no_proxy = merged;
  return env;
}

function checkTcpPortOpen(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const finish = (open: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

export default defineConfig({
  plugins: [react(), openCodeAcpDevBridge(), magtarDevRuntimeBridge()],
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
  },
  clearScreen: false,
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    restoreMocks: true,
  },
});
