import { enroll, enrollmentEnabled } from "./lib/accountEntitlements";
import type { DefaultSession, NextAuthOptions } from "next-auth";
import NextAuth from "next-auth";
import { getServerSession } from "next-auth/next";
import GoogleProvider from "next-auth/providers/google";
import EmailProvider from "next-auth/providers/email";
import { PrismaAdapter } from "@next-auth/prisma-adapter";

import { prisma } from "@/lib/db";
import { authSessionAge, findUserByEmail } from "@/lib/emailLogin";
import { normalizeMeetingEmail } from "@/lib/meetingLink";

type AccountPreferences = {
  uiLanguage?: string | null;
  timeZone?: string | null;
  speakerMode?: string;
  meetingLanguage?: string;
  minutesLanguage?: string;
  readingSize?: number;
  shareDays?: number;
  customInstructions?: string;
  customLayout?: string;
  minutesTemplate?: string;
  exportTemplate?: string;
  notifyReady?: boolean;
  publicDefault?: boolean;
  downloadDefault?: boolean;
  publicAvailable?: boolean;
  googleAvailable?: boolean;
};

declare module "next-auth" {
  interface Session {
    user?: NonNullable<DefaultSession["user"]> & AccountPreferences & { id: string; emailVerified: boolean };
  }
}

export const authOptions: NextAuthOptions = {
  adapter: {
    ...PrismaAdapter(prisma as unknown as Parameters<typeof PrismaAdapter>[0]),
    async getUserByEmail(email) {
      const user = await findUserByEmail(prisma, email.trim().toLowerCase());
      return user?.email ? { ...user, email: user.email } : null;
    },
  },
  session: { strategy: "database", maxAge: authSessionAge },
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      // The sign-in callback requires Google's verified claim before linking.
      allowDangerousEmailAccountLinking: true,
    }),
    EmailProvider({
      server: process.env.EMAIL_LOGIN_SERVER || process.env.EMAIL_SERVER,
      from: process.env.EMAIL_LOGIN_FROM || process.env.EMAIL_FROM,
    }),
  ],
  secret: process.env.NEXTAUTH_SECRET,
  pages: {
    signIn: "/signin",
    error: "/signin",
    verifyRequest: "/signin/verify",
  },
  callbacks: {
    async signIn({ user, profile, account }) {
      if (account?.provider !== "google") return true;

      const googleEmail = normalizeMeetingEmail(profile?.email);
      if (!profile || !("email_verified" in profile) || profile.email_verified !== true ||
          !googleEmail || normalizeMeetingEmail(user.email) !== googleEmail) return false;

      const current = await auth();
      if (current?.user && normalizeMeetingEmail(current.user.email) !== googleEmail) return false;

      // Google is authoritative for Gmail and Workspace. Other addresses need
      // proof of mailbox control before they can be linked for the first time.
      if (googleEmail.endsWith("@gmail.com") || ("hd" in profile && typeof profile.hd === "string" && profile.hd)) return true;
      if (current?.user?.emailVerified) return true;
      return Boolean(await prisma.account.findUnique({
        where: { provider_providerAccountId: { provider: "google", providerAccountId: account.providerAccountId } },
        select: { id: true },
      }));
    },
    async session({ session, user }) {
      if (user.emailVerified && enrollmentEnabled()) {
        const account = await prisma.user.findUnique({
          where: { id: user.id }, select: { quota: true, proTrial: true },
        });
        if (account && (!account.quota || !account.proTrial)) {
          await prisma.$transaction(tx => enroll(tx, user.id));
        }
      }
      const preferences = user as AccountPreferences;
      if (session.user) session.user = { ...session.user, id: user.id, emailVerified: !!user.emailVerified,
        meetingLanguage: preferences.meetingLanguage, minutesLanguage: preferences.minutesLanguage,
        customInstructions: preferences.customInstructions, customLayout: preferences.customLayout,
        minutesTemplate: preferences.minutesTemplate, exportTemplate: preferences.exportTemplate,
        notifyReady: preferences.notifyReady, publicDefault: preferences.publicDefault, downloadDefault: preferences.downloadDefault,
        publicAvailable: process.env.DEEPMEETING_PUBLIC_SHARES === "true",
        googleAvailable: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
        readingSize: preferences.readingSize, shareDays: preferences.shareDays,
        timeZone: preferences.timeZone, uiLanguage: preferences.uiLanguage, speakerMode: preferences.speakerMode };
      return session;
    },
  },
  events: {
    async signIn({ user, profile, account }) {
      const email = normalizeMeetingEmail(profile?.email);
      if (account?.provider === "google" && email && email === normalizeMeetingEmail(user.email)) {
        await prisma.$transaction(async tx => {
          await tx.user.updateMany({ where: { id: user.id, emailVerified: null }, data: { emailVerified: new Date() } });
          if (enrollmentEnabled()) await enroll(tx, user.id);
        });
      }
    },
  },
};

export function auth() {
  return getServerSession(authOptions);
}

// Route handler factory for App Router.
export const nextAuthHandler = NextAuth(authOptions);
