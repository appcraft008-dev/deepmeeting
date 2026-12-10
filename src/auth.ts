import type { DefaultSession, NextAuthOptions } from "next-auth";
import NextAuth from "next-auth";
import { getServerSession } from "next-auth/next";
import GoogleProvider from "next-auth/providers/google";
import EmailProvider from "next-auth/providers/email";
import { PrismaAdapter } from "@next-auth/prisma-adapter";

import { prisma } from "@/lib/db";
import { authSessionAge, findUserByEmail } from "@/lib/emailLogin";
import { normalizeMeetingEmail } from "@/lib/meetingLink";

declare module "next-auth" {
  interface Session {
    user?: NonNullable<DefaultSession["user"]> & { id: string; emailVerified: boolean };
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
      server: process.env.EMAIL_SERVER,
      from: process.env.EMAIL_FROM,
    }),
  ],
  secret: process.env.NEXTAUTH_SECRET,
  pages: {
    signIn: "/signin",
    verifyRequest: "/signin/verify",
  },
  callbacks: {
    async signIn({ user, profile, account }) {
      if (account?.provider !== "google") return true;

      const googleEmail = normalizeMeetingEmail(profile?.email);
      if (!profile || !("email_verified" in profile) || profile.email_verified !== true ||
          !googleEmail || normalizeMeetingEmail(user.email) !== googleEmail) return false;

      const current = await auth();
      return !current?.user || normalizeMeetingEmail(current.user.email) === googleEmail;
    },
    async session({ session, user }) {
      if (session.user) session.user = { ...session.user, id: user.id, emailVerified: !!user.emailVerified };
      return session;
    },
  },
  events: {
    async signIn({ user, profile, account }) {
      const email = normalizeMeetingEmail(profile?.email);
      if (account?.provider === "google" && email && email === normalizeMeetingEmail(user.email)) {
        await prisma.user.updateMany({ where: { id: user.id, emailVerified: null }, data: { emailVerified: new Date() } });
      }
    },
  },
};

export function auth() {
  return getServerSession(authOptions);
}

// Route handler factory for App Router.
export const nextAuthHandler = NextAuth(authOptions);
