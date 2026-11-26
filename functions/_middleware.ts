import { FlareDriveEnv } from "./utils/userStore";
import { dispatchWebdavRequest, withWebdavCors } from "./webdav/handler";

const STATIC_EXACT_PATHS = new Set([
  "/index.html",
  "/asset-manifest.json",
  "/manifest.json",
  "/robots.txt",
  "/favicon.png",
  "/favicon.ico",
  "/logo144.png",
  "/logo192.png",
  "/logo512.png",
  "/bg-dark.webp",
]);

function isWebUiOrStaticAsset(pathname: string): boolean {
  if (pathname === "/center" || pathname.startsWith("/center/")) {
    return true;
  }
  if (pathname.startsWith("/static/") || pathname.startsWith("/doc/")) {
    return true;
  }
  return STATIC_EXACT_PATHS.has(pathname);
}

export const onRequest: PagesFunction<FlareDriveEnv> = async function (
  context
) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return context.next();
  }

  if (pathname === "/webdav" || pathname.startsWith("/webdav/")) {
    return context.next();
  }

  const method = request.method.toUpperCase();

  if (method === "GET" || method === "HEAD") {
    if (isWebUiOrStaticAsset(pathname)) {
      return context.next();
    }

    const hasAuth = Boolean(request.headers.get("Authorization"));
    if (pathname === "/") {
      if (method === "GET" || !hasAuth) {
        return context.next();
      }
      return dispatchWebdavRequest(context, {
        rawPath: "",
        endpointPrefix: "/",
      });
    }

    const hasShareToken = Boolean(url.searchParams.get("t")?.trim());
    const isPublicRead = env.WEBDAV_PUBLIC_READ === "1";
    const acceptsHtml = (request.headers.get("Accept") || "").includes(
      "text/html"
    );

    if (
      method === "GET" &&
      !hasAuth &&
      !hasShareToken &&
      !isPublicRead &&
      acceptsHtml
    ) {
      return context.next();
    }
  }

  let rawPath: string;
  try {
    rawPath = pathname
      .replace(/^\/+/, "")
      .split("/")
      .filter(Boolean)
      .map((seg) => decodeURIComponent(seg))
      .join("/");
  } catch {
    return withWebdavCors(
      new Response("Bad Request: Invalid URL encoding", { status: 400 }),
      env
    );
  }

  return dispatchWebdavRequest(context, {
    rawPath,
    endpointPrefix: "/",
  });
};
