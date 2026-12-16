import "./env";
import { createTransport, type SendMailOptions } from "nodemailer";

export async function sendDeepMeetingMail(message: { to: string; subject: string; text: string; attachments?: SendMailOptions["attachments"] }, purpose: "meeting" | "login" = "meeting") {
  const useLoginTransport = purpose === "login" || (!process.env.EMAIL_SERVER && !process.env.EMAIL_FROM);
  const server = (useLoginTransport ? process.env.EMAIL_LOGIN_SERVER : undefined) || process.env.EMAIL_SERVER;
  const from = (useLoginTransport ? process.env.EMAIL_LOGIN_FROM : undefined) || process.env.EMAIL_FROM;
  if (!server || !from) throw new Error("Email delivery is not configured.");

  const url = new URL(server);
  url.searchParams.set("connectionTimeout", "10000");
  url.searchParams.set("greetingTimeout", "10000");
  url.searchParams.set("socketTimeout", "20000");
  const transport = createTransport(url.toString());
  const sent = await transport.sendMail({ from, ...message });
  if (sent.accepted.length === 0) throw new Error("The recipient could not be reached.");
}
