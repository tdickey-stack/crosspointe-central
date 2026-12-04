/* eslint-disable max-len */

import {ApprovalAccessError, approvalId} from "./access.js";

export function createApprovalsHandler({service, access, media, notifications, firestore,
  allowedOrigins = ["https://central.crosspointe.tv"], emulator = false}) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    response.set("Referrer-Policy", "no-referrer");
    try {
      const origin = String(request.headers?.origin || "");
      if (origin && !allowedOrigins.includes(origin) && !(emulator && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
        throw new ApprovalAccessError("This origin cannot access approvals.", 403);
      }
      if (!["GET", "POST"].includes(request.method)) {
        response.set("Allow", "GET, POST");
        throw new ApprovalAccessError("Method not allowed.", 405);
      }
      if (request.method === "POST" && (!request.is?.("application/json") || !request.body || Array.isArray(request.body) || typeof request.body !== "object")) {
        throw new ApprovalAccessError("Send a JSON request.", 400);
      }
      if (request.rawBody?.length > 512 * 1024) throw new ApprovalAccessError("This request is too large.", 413);
      const path = String(request.path || request.url || "").split("?")[0];
      if (path.endsWith("/access")) {
        if (request.method !== "POST") throw new ApprovalAccessError("Open the review link.", 405);
        const action = request.body.action;
        if (!["requestLink", "exchangeLink"].includes(action)) throw new ApprovalAccessError("Unknown access action.");
        response.status(200).json(await access[action](request.body, request.ip || "unknown"));
        return;
      }
      const actor = await access.verifyRequest(request);
      if (request.method === "GET") {
        if (request.query?.packageId) {
          const packageId = approvalId(request.query.packageId);
          const result = await service.get(actor, packageId);
          if (result.canManage) result.package.deliveryIssues = await notifications.issues(packageId);
          response.status(200).json(result);
        } else {
          const result = await service.list(actor, request.query?.studioProjectId !== undefined ? {studioProjectId: request.query.studioProjectId} : undefined);
          const user = actor.guest ? null : (await firestore.doc(`centralAdmin/root/users/${actor.uid}`).get()).data();
          const connection = user?.notificationIntegrations?.pumble;
          result.preferences = {...result.preferences, pumbleLinked: !!(connection?.status === "linked" && connection.userId && connection.botId && connection.workspaceId), pumbleLinkUrl: "/admin/settings"};
          response.status(200).json(result);
        }
        return;
      }
      const command = request.body;
      if (command.packageId) approvalId(command.packageId);
      let result;
      if (["createUpload", "completeUpload", "retryAsset"].includes(command.action)) {
        result = await media[command.action](actor, command);
      } else if (command.action === "retryNotification") {
        approvalId(command.eventId);
        result = await notifications.retry(actor, command);
      } else {
        if (command.action === "setPreferences" && command.pumble) {
          const user = actor.guest ? null : (await firestore.doc(`centralAdmin/root/users/${actor.uid}`).get()).data();
          if (user?.notificationIntegrations?.pumble?.status !== "linked") throw new ApprovalAccessError("Link Pumble in Central settings first.");
        }
        result = await service.execute(actor, command);
      }
      response.status(200).json(result);
    } catch (error) {
      const status = [400, 401, 403, 404, 405, 409, 413, 415, 422, 429, 503].includes(error.status || error.statusCode) ? (error.status || error.statusCode) : 500;
      if (status === 429) response.set("Retry-After", "60");
      if (status === 500) console.error("Approvals request failed", {code: String(error.code || "internal").slice(0, 100)});
      response.status(status).json({error: status === 500 ? "Central Approvals is temporarily unavailable. Please retry." : error.message,
        code: status === 500 ? "approvals-unavailable" : error.code || "approvals-request-failed"});
    }
  };
}
