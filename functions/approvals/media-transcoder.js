/* eslint-disable max-len */

const TRANSCODER_ENDPOINT = "https://transcoder.googleapis.com/v1";
export const REVIEW_FILE_NAME = "review.mp4";
export const TRANSCODER_MIN_SECONDS = 5;

export class TranscoderRequestError extends Error {
  constructor(status) {
    super(`Cloud Transcoder request failed (${status}).`);
    this.status = status;
  }
}

export function reviewFitsDimensions(width, height) {
  return Math.max(width, height) <= 1920 && Math.min(width, height) <= 1080;
}

export function targetVideoBitrate({displayWidth, displayHeight, frameRate}) {
  const areaRatio = Math.max(0.13, Math.min(1, displayWidth * displayHeight / (1920 * 1080)));
  const rateRatio = Math.max(0.75, Math.min(2, frameRate / 30));
  return Math.round(4_000_000 * areaRatio * rateRatio);
}

export function reviewPath(asset) {
  return `${asset.storagePath.slice(0, asset.storagePath.lastIndexOf("/"))}/review-${asset.processingAttempt}/${REVIEW_FILE_NAME}`;
}

export function reviewJob(asset, bucketName) {
  const {displayWidth: width, displayHeight: height, frameRate, audioTracks} = asset.sourceInfo;
  const landscape = width >= height;
  const maxWidth = landscape ? 1920 : 1080;
  const maxHeight = landscape ? 1080 : 1920;
  const constrainWidth = maxWidth / width < maxHeight / height;
  const even = (value) => Math.max(2, Math.floor(value / 2) * 2);
  // Leave the color format unset for passthrough. Explicit SDR conversion
  // can reject ordinary SDR inputs with no color metadata.
  const h264 = {
    // With one dimension, the service calculates the other from the source's
    // aspect ratio and applies rotation metadata during encoding.
    ...(constrainWidth ? {widthPixels: even(Math.min(maxWidth, width))} :
      {heightPixels: even(Math.min(maxHeight, height))}),
    // DOWNSAMPLE preserves the input rate for any source up to this ceiling.
    frameRate: Math.min(120, Math.ceil(frameRate)),
    frameRateConversionStrategy: "DOWNSAMPLE",
    bitrateBps: targetVideoBitrate(asset.sourceInfo),
    pixelFormat: "yuv420p",
    profile: "high",
    rateControlMode: "crf",
    crfLevel: 22,
    preset: "medium",
    gopDuration: "2s",
  };
  const outputPath = reviewPath(asset);
  const config = {
    elementaryStreams: [{key: "video", videoStream: {h264}}],
    muxStreams: [{key: "review", fileName: REVIEW_FILE_NAME, container: "mp4", elementaryStreams: ["video"]}],
  };
  if (audioTracks) {
    config.elementaryStreams.push({
      key: "audio",
      audioStream: {codec: "aac", bitrateBps: 128000, channelCount: 2, sampleRateHertz: 48000},
    });
    config.muxStreams[0].elementaryStreams.push("audio");
  }
  return {
    inputUri: `gs://${bucketName}/${asset.storagePath}`,
    outputUri: `gs://${bucketName}/${outputPath.slice(0, outputPath.lastIndexOf("/") + 1)}`,
    config,
    labels: {central_approval_asset: asset.id, central_approval_attempt: String(asset.processingAttempt)},
    mode: "PROCESSING_MODE_BATCH",
  };
}

export function createTranscoderClient({fetch, getAccessToken, projectId, location, bucketName}) {
  const parent = `projects/${projectId}/locations/${location}/jobs`;
  async function request(path, options = {}) {
    const token = await getAccessToken();
    const accessToken = typeof token === "string" ? token : token?.access_token;
    if (!accessToken) throw new Error("Cloud Transcoder credentials are unavailable.");
    const response = await fetch(`${TRANSCODER_ENDPOINT}/${path}`, {
      ...options,
      signal: AbortSignal.timeout(20_000),
      headers: {"Authorization": `Bearer ${accessToken}`, "Content-Type": "application/json"},
    });
    if (!response.ok) throw new TranscoderRequestError(response.status);
    return response.json();
  }
  return {
    start: (asset) => request(parent, {method: "POST", body: JSON.stringify(reviewJob(asset, bucketName))}),
    get: (name) => {
      if (!/^projects\/[\w-]+\/locations\/[\w-]+\/jobs\/[\w-]+$/.test(name)) {
        throw new Error("Invalid Cloud Transcoder job name.");
      }
      return request(name);
    },
    async find(asset) {
      const {inputUri, labels} = reviewJob(asset, bucketName);
      const query = new URLSearchParams({filter: `inputUri="${inputUri}"`, pageSize: "25"});
      do {
        const result = await request(`${parent}?${query}`);
        const job = result.jobs?.find((job) =>
          job.labels?.central_approval_asset === labels.central_approval_asset &&
          job.labels?.central_approval_attempt === labels.central_approval_attempt);
        if (job) return job;
        if (result.nextPageToken) query.set("pageToken", result.nextPageToken);
        else query.delete("pageToken");
      } while (query.has("pageToken"));
      return undefined;
    },
  };
}
