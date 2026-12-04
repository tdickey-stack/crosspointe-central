const guestSessionMs = 7 * 24 * 60 * 60 * 1000;
const isPackageId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);

export function readReviewFragment(fragment, packageId) {
  if (!fragment.startsWith("#review=") && fragment !== "#review") return null;
  const token = /^#review=([a-f0-9]{64})$/.exec(fragment)?.[1];
  return { packageId: isPackageId(packageId) ? packageId : "", token: isPackageId(packageId) && token ? token : null };
}

export function consumeReviewFragment(location, history) {
  const url = new URL(location.href);
  const link = readReviewFragment(url.hash, url.searchParams.get("packageId"));
  if (link) {
    url.hash = "";
    history.replaceState(history.state, "", url);
  }
  return link;
}

export function takeInitialReviewLink(browser) {
  const initial = browser.CENTRAL_APPROVALS_REVIEW_LINK;
  delete browser.CENTRAL_APPROVALS_REVIEW_LINK;
  return initial ?
    readReviewFragment(initial.fragment, initial.packageId) :
    consumeReviewFragment(browser.location, browser.history);
}

export function guestPackageId(claims, now = Date.now()) {
  const verifiedAt = claims?.approvalsVerifiedAtMs;
  return claims?.approvalsGuest === true && isPackageId(claims.approvalsPackageId) &&
    Number.isSafeInteger(verifiedAt) && verifiedAt > 0 && verifiedAt <= now + 60000 && now - verifiedAt < guestSessionMs ?
    claims.approvalsPackageId : "";
}

export function chooseApprovalSession({ packageId, mode, staff, guest, openingLink }) {
  if (openingLink || mode === "signedOut") return null;
  if (mode === "staff") return staff ? { kind: "staff", user: staff } : null;
  if (mode === "guest" && !guest) return null;
  if (guest && (mode === "guest" || packageId || !staff)) {
    return guest.packageId && (!packageId || packageId === guest.packageId) ? { kind: "guest", user: guest.user } : null;
  }
  return staff ? { kind: "staff", user: staff } : null;
}

export function createReviewLinkExchange({ packageId, token }, exchange) {
  const abort = new AbortController();
  let pending = null;
  let result = null;
  let secret = token;
  function clear() {
    secret = null;
    result = null;
    abort.abort();
  }
  return {
    packageId,
    clear,
    open(signIn) {
      if (result) return Promise.resolve(result);
      if (pending) return pending;
      if (abort.signal.aborted) return Promise.resolve({ status: "canceled" });
      if (!secret) return Promise.resolve({ status: "invalid" });
      pending = Promise.resolve().then(async () => {
        if (abort.signal.aborted) return { status: "canceled" };
        try {
          const { customToken } = await exchange({ packageId, token: secret }, abort.signal);
          if (abort.signal.aborted) return { status: "canceled" };
          const user = await signIn(customToken, abort.signal);
          if (abort.signal.aborted) return { status: "canceled" };
          secret = null;
          result = { status: "ready", user };
          return result;
        } catch (error) {
          if (abort.signal.aborted) return { status: "canceled" };
          if ([400, 401, 403, 404, 410].includes(error.status)) {
            secret = null;
            return { status: "invalid" };
          }
          return { status: "retry" };
        } finally {
          pending = null;
        }
      });
      return pending;
    },
  };
}
