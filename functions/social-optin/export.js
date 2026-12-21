import {suppressEmail} from "./index.js";

const fields = ["status", "topic", "address", "confirmedAt", "smsConsent",
  "smsStatus", "mobile"];

// Downloads are review files. They never activate a provider subscription.
export function createConsentExport({db, authorize}) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const fail = (code) => res.status(code).json({
      error: "Unable to manage confirmed email requests.",
    });
    if (req.method !== "POST") return fail(405);
    try {
      if (await authorize(req) !== true) return fail(403);
      const {topic, action, address} = req.body || {};
      if (!["newsletter", "next"].includes(topic)) return fail(400);
      if (action === "suppressEmail") {
        if (!await suppressEmail(db, address, topic)) return fail(400);
        return res.json({suppressed: true});
      }
      if (action !== "exportConfirmed") return fail(400);
      const {docs} = await db.collection("centralSocialEmailConsents")
          .where("status", "==", "confirmed").select(...fields).get();
      const rows = docs.map((doc) => doc.data())
          .filter((row) => (row.topic || "next") === topic)
          .map((row) => {
            const {address, status, confirmedAt, smsConsent, mobile} = row;
            if (status !== "confirmed" || typeof address !== "string" ||
                !/^[^\s@",]+@[^\s@",]+$/.test(address)) throw new Error();
            const data = {address, confirmedAt: confirmedAt.toDate()
                .toISOString()};
            if (topic === "newsletter") {
              if (!/^\+\d{7,15}$/.test(mobile) ||
                  typeof smsConsent !== "boolean") throw new Error();
              Object.assign(data, {mobile, smsConsent,
                smsStatus: row.smsStatus || "unknown"});
            }
            return data;
          });
      return res.json({rows});
    } catch (error) {
      return fail([401, 403].includes(error.status) ? error.status : 503);
    }
  };
}
