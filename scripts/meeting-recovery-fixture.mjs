import assert from "node:assert/strict";
import { createServer } from "node:net";

export async function startFixtureMailbox() {
  const messages = [];
  const server = createServer(socket => {
    let buffer = "";
    let data = null;
    socket.setEncoding("utf8");
    socket.write("220 fixture ESMTP\r\n");
    socket.on("data", chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line === ".") {
            messages.push(data);
            data = null;
            socket.write("250 OK\r\n");
          } else data += line + "\n";
        } else if (line === "DATA") {
          data = "";
          socket.write("354 Send message\r\n");
        } else if (line === "QUIT") socket.end("221 Bye\r\n");
        else socket.write("250 OK\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { messages, close: () => server.close(), address: "smtp://127.0.0.1:" + server.address().port };
}

export async function verifyMeetingRecovery({ origin, guestCookie, meetingId, messages, audio, prisma }) {
  const json = (body, cookie) => ({
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const signIn = async email => {
    const requested = await fetch(origin + "/api/auth/otp/request", json({ email, lang: "en" }));
    assert.equal(requested.status, 200);
    const { challenge } = await requested.json();
    const message = messages.at(-1);
    assert.ok(message.includes("To: " + email.toLowerCase()));
    const raw = message.slice(message.indexOf("\n\n") + 2);
    const body = /Content-Transfer-Encoding: base64/i.test(message) ? Buffer.from(raw, "base64").toString() : raw;
    const code = body.match(/^\d{6}$/m)?.[0];
    assert.match(code, /^\d{6}$/);
    const verified = await fetch(origin + "/api/auth/otp/verify", json({ email, challenge, code }));
    assert.equal(verified.status, 200);
    return { cookie: verified.headers.get("set-cookie").split(";")[0], challenge };
  };
  const list = async cookie => {
    const response = await fetch(origin + "/api/meetings", { headers: { cookie } });
    assert.equal(response.status, 200);
    return (await response.json()).meetings;
  };
  const claim = (body, cookie) => fetch(origin + "/api/auth/claim-guest", json(body, cookie));
  const history = await fetch(origin + "/my-meetings", { redirect: "manual", headers: { cookie: guestCookie } });
  assert.equal(history.status, 200, "Guest browser can open My Meetings");
  assert.ok((await list(guestCookie)).some(x => x.id === meetingId && x.saved === false));
  const details = await fetch(origin + "/api/meetings/" + meetingId, { headers:{cookie:guestCookie} });
  const guestMeeting = (await details.json()).meeting;
  assert.equal(guestMeeting.canSave, true);
  assert.equal(Object.hasOwn(guestMeeting, "guestId"), false);

  const fields = new FormData();
  fields.set("title", "Second recovery fixture");
  fields.set("meetingAt", new Date().toISOString());
  fields.set("file", new File([audio, new Uint8Array([0])], "second-fixture.wav"));
  const otherUpload = await fetch(origin + "/api/meetings", { method:"POST", body:fields, headers:{ cookie:guestCookie } });
  assert.equal(otherUpload.status, 200);
  const { id: otherId } = await otherUpload.json();
  assert.notEqual(otherId, meetingId);
  assert.equal((await claim({ scope: "current", meetingId }, guestCookie)).status, 401);

  const email = "recovery-" + meetingId + "@example.test";
  const { cookie: firstLogin, challenge: firstChallenge } = await signIn(email);
  const browserWithLogin = guestCookie + "; " + firstLogin;
  assert.ok((await list(browserWithLogin)).some(x => x.id === meetingId && x.saved === false), "Signing in does not claim anything");
  assert.ok(!(await list(firstLogin)).some(x => x.id === meetingId));
  assert.equal((await claim({ scope: "current", meetingId }, firstLogin)).status, 404);
  assert.equal((await claim({}, browserWithLogin)).status, 400);
  const saved = await claim({ scope: "current", meetingId }, browserWithLogin);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).claimed, 1);
  assert.ok(!(await list(guestCookie)).some(x => x.id === meetingId));

  // Sign in again without carrying over the original device's session or guest cookie.
  const aged = await prisma.emailLoginCode.updateMany({
    where: { challenge: firstChallenge }, data: { sentAt: new Date(Date.now() - 61_000) },
  });
  assert.equal(aged.count, 1);
  const { cookie: secondLogin } = await signIn(email.toUpperCase());
  assert.notEqual(secondLogin, firstLogin);
  assert.ok((await list(secondLogin)).some(x => x.id === meetingId && x.saved === true), "New cookie-less browser can recover saved meetings");
  assert.ok(!(await list(secondLogin)).some(x => x.id === otherId), "Only the selected meeting was claimed");
  const { cookie: wrongAccount } = await signIn("unrelated-" + meetingId + "@example.test");
  assert.equal((await fetch(origin + "/api/meetings/" + meetingId, { headers:{cookie:wrongAccount} })).status, 404);
  const all = await claim({ scope:"all" }, browserWithLogin);
  assert.equal(all.status, 200);
  assert.ok((await list(secondLogin)).some(x => x.id === otherId && x.saved === true));
  fields.set("title", "Signed-in recovery fixture");
  fields.set("file", new File([audio, new Uint8Array([0, 0])], "signed-in-fixture.wav"));
  const signedInUpload = await fetch(origin + "/api/meetings", { method:"POST", body:fields, headers:{ cookie:firstLogin } });
  assert.equal(signedInUpload.status, 200);
  const { id: signedInId } = await signedInUpload.json();
  assert.ok((await list(secondLogin)).some(x => x.id === signedInId && x.saved === true));
  assert.ok(!(await list(wrongAccount)).some(x => x.id === signedInId));
  console.log("PASS guest history, explicit single/all claim, actual OTP with isolated SMTP and recovery in another browser");
}
