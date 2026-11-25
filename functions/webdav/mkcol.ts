import { RequestHandlerParams, ROOT_OBJECT } from "./utils";
import {
  ensureRootDirectoryMarkers,
  toPhysicalPath,
} from "../utils/userStore";

export async function handleRequestMkcol({
  bucket,
  path,
  virtualPath,
  user,
}: RequestHandlerParams) {
  if (virtualPath === "") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  // Check if the resource already exists
  const resource = await bucket.head(path);
  if (resource !== null) {
    return new Response("Method Not Allowed", { status: 405 });
  }

  // Check if the parent directory exists
  const virtualParentPath = virtualPath.replace(/(\/|^)[^/]*$/, "");
  if (virtualParentPath === "") {
    if (user?.rootPath) {
      await ensureRootDirectoryMarkers(bucket, user.rootPath);
    }
  } else {
    const physicalParent = toPhysicalPath(
      user?.rootPath || "",
      virtualParentPath
    );
    const parentDir =
      physicalParent === "" ? ROOT_OBJECT : await bucket.head(physicalParent);
    if (parentDir === null) return new Response("Conflict", { status: 409 });
  }

  await bucket.put(path, "", {
    httpMetadata: { contentType: "application/x-directory" },
  });

  return new Response("Created", { status: 201 });
}
