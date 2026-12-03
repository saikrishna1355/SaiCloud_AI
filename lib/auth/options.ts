import type { NextAuthOptions } from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import { collections } from '@/lib/database/db';
import { id } from '@/lib/security/crypto';
import { cookies } from 'next/headers';
import {
  INVITE_COOKIE,
  invitationFromToken,
  validInvitation,
  acceptInvitation,
} from '@/services/invitations';
export const authOptions: NextAuthOptions = {
  secret: process.env.AUTH_SECRET,
  session: { strategy: 'jwt', maxAge: 86400 },
  providers: [
    GoogleProvider({
      clientId: process.env.AUTH_GOOGLE_ID || '',
      clientSecret: process.env.AUTH_GOOGLE_SECRET || '',
      authorization: { params: { scope: 'openid email profile' } },
    }),
  ],
  pages: { signIn: '/login', error: '/login' },
  callbacks: {
    async signIn({ user, profile }) {
      if (!user.email || !(profile as { email_verified?: boolean })?.email_verified) return false;
      const c = await collections(),
        email = user.email.toLowerCase(),
        existing = await c.users.findOne({ email });
      if (existing?.disabled) return false;
      const inviteToken = (await cookies()).get(INVITE_COOKIE)?.value;
      const pending = inviteToken ? await invitationFromToken(inviteToken) : null;
      const linkAllowed = validInvitation(pending, email);
      if (existing) {
        if (user.image && user.image !== existing.image)
          await c.users.updateOne({ _id: existing._id }, { $set: { image: user.image } });
        if (linkAllowed && inviteToken) await acceptInvitation(inviteToken, existing);
        return true;
      }
      const owner = email === process.env.ADMIN_EMAIL?.toLowerCase();
      const invitation = await c.invitations.findOne({
        email,
        expiresAt: { $gt: new Date() },
        acceptedAt: { $exists: false },
        revokedAt: null,
      });
      if (!owner && !invitation && !linkAllowed) return false;
      await c.users.updateOne(
        { email },
        {
          $setOnInsert: {
            _id: id(),
            email,
            name: user.name || email,
            role: owner ? 'Owner' : 'Contributor',
            image: user.image || undefined,
            sessionVersion: 0,
            aiProcessingEnabled: true,
            createdAt: new Date(),
          },
        },
        { upsert: true },
      );
      if (linkAllowed && inviteToken) {
        const registered = await c.users.findOne({ email });
        if (registered) await acceptInvitation(inviteToken, registered);
      }
      return true;
    },
    async jwt({ token }) {
      if (token.email && token.version === undefined) {
        const u = await (await collections()).users.findOne({ email: token.email.toLowerCase() });
        if (token.version === undefined) token.version = u?.sessionVersion;
      }
      return token;
    },
    async session({ session, token }) {
      (session as unknown as { version: unknown }).version = token.version;
      return session;
    },
  },
};
