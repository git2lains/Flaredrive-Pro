import { FlareDriveEnv } from "../utils/userStore";
import { dispatchWebdavRequest } from "./handler";
import { WEBDAV_ENDPOINT } from "./utils";

export const onRequest: PagesFunction<FlareDriveEnv> = async function (
  context
) {
  return dispatchWebdavRequest(context, {
    endpointPrefix: WEBDAV_ENDPOINT,
  });
};
