declare module "nodemailer" {
  export type SendMailOptions = {
    from: string;
    to: string;
    subject: string;
    text: string;
    attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
  };

  export function createTransport(url: string): {
    sendMail(message: SendMailOptions): Promise<{ accepted: string[] }>;
  };
}
