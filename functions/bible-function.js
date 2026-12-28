import {getFirestore} from "firebase-admin/firestore";
import {defineSecret} from "firebase-functions/params";
import {onRequest} from "firebase-functions/v2/https";
import {reserveEsvRequest} from "./bible-quota.js";
import {createBibleHandler} from "./bible-handler.js";
import {readChapter} from "./bible-providers.js";

const esvKey = defineSecret("CENTRAL_ESV_API_KEY");

export const centralBibleChapter = onRequest(
    {
      region: "us-central1",
      timeoutSeconds: 30,
      maxInstances: 3,
      secrets: [esvKey],
    },
    createBibleHandler({
      emulator: process.env.FUNCTIONS_EMULATOR === "true",
      load: (query) => readChapter({
        ...query,
        reserve: () => reserveEsvRequest(getFirestore()),
        esvKey: esvKey.value(),
      }),
    }),
);
