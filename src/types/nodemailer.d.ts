declare module "nodemailer" {
  export function createTransport(url: string): {
    sendMail(message: { from: string; to: string; subject: string; text: string }): Promise<{ accepted: string[] }>;
  };
}
