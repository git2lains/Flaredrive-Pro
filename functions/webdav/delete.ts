import { forbidden, listAll, RequestHandlerParams } from "./utils";
import { applyStorageDelta } from "../utils/userStore";

export async function handleRequestDelete({
  bucket,
  path,
  virtualPath,
  env,
}: RequestHandlerParams) {
  // Prevent accidental or malicious full-root wipe via DELETE /webdav/
  if (virtualPath === "" || path === "") {
    return forbidden("禁止直接删除根目录");
  }

  let deletedBytes = 0;

  const obj = await bucket.head(path);
  if (obj === null) {
    const list = await bucket.list({ prefix: `${path}/`, limit: 1 });
    if (
      list.objects.length === 0 &&
      (!list.delimitedPrefixes || list.delimitedPrefixes.length === 0)
    ) {
      return new Response(null, { status: 204 });
    }
  } else {
    await bucket.delete(path);
    deletedBytes += obj.size;
    if (obj.httpMetadata?.contentType !== "application/x-directory") {
      await applyStorageDelta(bucket, env, path, -deletedBytes);
      return new Response(null, { status: 204 });
    }
  }

  const children = listAll(bucket, `${path}/`, true);
  for await (const child of children) {
    await bucket.delete(child.key);
    deletedBytes += child.size;
  }

  if (deletedBytes > 0) {
    await applyStorageDelta(bucket, env, `${path}/`, -deletedBytes);
  }

  return new Response(null, { status: 204 });
}
