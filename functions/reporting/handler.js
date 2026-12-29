/* eslint-disable require-jsdoc */

import {applyStaffPageAccess_} from "../team-permissions.js";
import {listWorkflowOptions, readWorkflowOption} from "./workflow-source.js";
import {creativeTrackerSources} from "./creative-sources.js";
import {ReportingError, createReportingStore} from "./store.js";
import {canConnectTikTok, createTikTokConnection} from "./tiktok-connection.js";

const viewLevels = ["view", "propose", "edit", "approve", "admin"];
const editLevels = ["edit", "approve", "admin"];

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export async function verifySignIn(request, auth) {
  const match = /^Bearer ([^\s]+)$/i.exec(
      String(request.headers && request.headers.authorization || ""),
  );
  if (!match) {
    throw new ReportingError(401, "firebase-auth-required",
        "Sign in to Central to open reporting.");
  }
  let claims;
  try {
    claims = await auth.verifyIdToken(match[1], true);
  } catch (error) {
    throw new ReportingError(401, "firebase-auth-invalid",
        "Your sign-in expired. Sign in again.");
  }
  const email = normalizeEmail(claims && claims.email);
  const uid = claims && claims.uid;
  if (typeof uid !== "string" || !uid || uid.includes("/") || !email ||
      claims.email_verified !== true || claims.approvalsGuest === true) {
    throw new ReportingError(403, "reporting-verified-staff-required",
        "A verified Central account is required to open reporting.");
  }
  return {uid, email};
}

export function getAccess(snapshot, actor) {
  const user = snapshot.data();
  const email = normalizeEmail(user && user.email);
  if (!user || user.active !== true || (email && email !== actor.email)) {
    throw new ReportingError(403, "reporting-active-profile-required",
        "An active Central access record is required to open reporting.");
  }
  const permissions = applyStaffPageAccess_(
      user.pageAccess || {}, user.accountType,
  );
  const reportingView = viewLevels.includes(permissions.reporting);
  const scoreboardView = viewLevels.includes(permissions.scoreboard);
  const edit = editLevels.includes(permissions.reporting);
  const canPlace = editLevels.includes(permissions.scoreboard) &&
    Array.isArray(user.scoreboardMinistries);
  return {
    view: reportingView || scoreboardView,
    reportingView,
    scoreboardView,
    edit,
    finance: viewLevels.includes(permissions.reportingFinance),
    financeEdit: edit && editLevels.includes(permissions.reportingFinance),
    manage: permissions.reporting === "admin",
    ...(canPlace ? {scoreboardMinistries: user.scoreboardMinistries.filter(
        (name) => typeof name === "string",
    )} : {}),
  };
}

function requireAccess(access, permission) {
  if (!access[permission]) {
    const messages = {
      view: "Reporting or Scoreboard access is required to view these metrics.",
      edit: "Reporting editing access is required to save observations.",
      manage: "Reporting Admin access is required to manage metrics.",
    };
    throw new ReportingError(403, "reporting-access-required",
        messages[permission]);
  }
  return access;
}

export function createReportingHandler({firestore, auth, fetchWorkflowPage,
  env = process.env, tiktokOptions = {}}) {
  const store = createReportingStore(firestore);

  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    if (request.method !== "GET" && request.method !== "POST") {
      response.set("Allow", "GET, POST");
      response.status(405).json({
        error: "Method not allowed.",
        code: "method-not-allowed",
      });
      return;
    }

    try {
      const actor = await verifySignIn(request, auth);
      const profile = firestore.doc("centralAdmin/root/users/" + actor.uid);
      const access = getAccess(await profile.get(), actor);
      requireAccess(access, "view");
      if (request.method === "GET") {
        const year = request.query && request.query.year;
        const report = await store.list(year, access);
        if (canConnectTikTok(access, actor, env)) report.tiktokAdmin = true;
        if (access.scoreboardView) {
          report.creativeSources = creativeTrackerSources(
              process.env.REPORTING_CREATIVE_SHEET_ID,
          );
        }
        response.status(200).json(report);
        return;
      }

      const body = request.body || {};
      const getTransactionAccess = (permission) => async (transaction) =>
        requireAccess(getAccess(await transaction.get(profile), actor),
            permission);
      if (body.action === "tiktok") {
        if (!canConnectTikTok(access, actor, env) ||
            request.headers.origin !== "https://central.crosspointe.tv") {
          throw new ReportingError(403, "reporting-access-required",
              "TikTok connection access is required.");
        }
        try {
          const connection = createTikTokConnection({firestore, env,
            ...tiktokOptions});
          response.status(200).json(await connection.admin(actor, body));
        } catch (err) {
          if (err instanceof ReportingError) throw err;
          throw new ReportingError(503, "reporting-tiktok",
              "TikTok connection is temporarily unavailable.");
        }
      } else if (body.action === "boardCreate" ||
          body.action === "boardLayout") {
        const board = await store.writeBoard(body, actor,
            getTransactionAccess("view"));
        response.status(200).json({board});
      } else if (body.action === "service") {
        requireAccess(access, "edit");
        const service = await store.saveService(body.service, actor,
            getTransactionAccess("edit"));
        response.status(200).json({service});
      } else if (body.action === "save") {
        requireAccess(access, "edit");
        const saved = await store.save(body.entries, actor,
            getTransactionAccess("edit"));
        response.status(200).json(saved);
      } else if (body.action === "features") {
        const metric = await store.updatePlacement(body, actor,
            getTransactionAccess("view"));
        response.status(200).json({metric});
      } else if (body.action === "workflowOptions") {
        requireAccess(access, "manage");
        const workflows = await listWorkflowOptions(fetchWorkflowPage);
        response.status(200).json({workflows});
      } else if (body.action === "workflowTracking" ||
          body.action === "workflowTrackingEnabled") {
        requireAccess(access, "manage");
        const getManageAccess = getTransactionAccess("manage");
        const metric = body.action === "workflowTracking" ?
          await store.createWorkflowMetric(body,
              await readWorkflowOption(fetchWorkflowPage, body.workflowId),
              actor, getManageAccess) :
          await store.setWorkflowEnabled(body, actor, getManageAccess);
        response.status(200).json({metric});
      } else if (body.action === "metric" || body.action === "placement") {
        requireAccess(access, "manage");
        const getManageAccess = getTransactionAccess("manage");
        const metric = body.action === "metric" ?
          await store.createMetric(body.metric, actor, getManageAccess) :
          await store.updatePlacement(body, actor, getManageAccess);
        response.status(200).json({metric});
      } else {
        throw new ReportingError(400, "reporting-invalid-action",
            "Choose a valid reporting action.");
      }
    } catch (error) {
      if (error instanceof ReportingError) {
        response.status(error.status).json({
          error: error.message,
          code: error.code,
          ...(Object.keys(error.details).length ?
            {details: error.details} : {}),
        });
      } else {
        console.error("Reporting request failed.", {
          code: String(error && error.code || ""),
        });
        response.status(500).json({
          error: "Reporting is temporarily unavailable.",
          code: "reporting-unavailable",
        });
      }
    }
  };
}
