export async function request(user, body) {
  const token = await user.getIdToken();
  const path = ["analytics","catalog"].includes(body.action) ? "/api/keyword-analytics" :
    ["createSms","reviewSmsDelete","deleteSms"].includes(body.action) ? "/api/keyword-setup" : "/api/sermon-links";
  const response = await fetch(path, {
    method:"POST", headers:{Authorization:"Bearer " + token, "Content-Type":"application/json"},
    body:JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error || "Central couldn’t load the links. Try again."), {
      status:response.status, code:result?.status,
    });
  }
  return result;
}
