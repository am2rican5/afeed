import { version } from "../package.json";

export const releaseVersion = process.env.AFEED_BUILD_TAG?.replace(/^v/, "") || version;
