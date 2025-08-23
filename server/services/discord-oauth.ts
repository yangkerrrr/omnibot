import passport from 'passport';
import { Strategy as DiscordStrategy } from 'passport-discord';
import session from 'express-session';
import { Express } from 'express';
import { storage } from '../storage';

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || process.env.CLIENT_SECRET;
const DISCORD_CALLBACK_URL = process.env.DISCORD_CALLBACK_URL || `${process.env.REPLIT_DOMAINS?.split(',')[0] || 'http://localhost:5000'}/api/auth/callback`;

export function initializeDiscordAuth(app: Express) {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    console.error('Discord OAuth credentials not provided');
    return;
  }

  // Session configuration
  app.use(session({
    secret: process.env.SESSION_SECRET || 'omniban-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  }));

  app.use(passport.initialize());
  app.use(passport.session());

  // Discord strategy
  passport.use(new DiscordStrategy({
    clientID: DISCORD_CLIENT_ID,
    clientSecret: DISCORD_CLIENT_SECRET,
    callbackURL: DISCORD_CALLBACK_URL,
    scope: ['identify', 'guilds'],
  }, async (accessToken, refreshToken, profile, done) => {
    try {
      let user = await storage.getUserByDiscordId(profile.id);
      
      if (user) {
        // Update existing user
        user = await storage.updateUser(profile.id, {
          username: profile.username,
          discriminator: profile.discriminator,
          avatar: profile.avatar,
          accessToken,
          refreshToken,
        });
      } else {
        // Create new user
        user = await storage.createUser({
          discordId: profile.id,
          username: profile.username,
          discriminator: profile.discriminator,
          avatar: profile.avatar,
          accessToken,
          refreshToken,
        });
      }

      return done(null, user);
    } catch (error) {
      console.error('Error in Discord OAuth:', error);
      return done(error, undefined);
    }
  }));

  passport.serializeUser((user: any, done) => {
    done(null, user.discordId);
  });

  passport.deserializeUser(async (discordId: string, done) => {
    try {
      const user = await storage.getUserByDiscordId(discordId);
      done(null, user);
    } catch (error) {
      done(error, null);
    }
  });

  // Auth routes
  app.get('/api/auth/discord', passport.authenticate('discord'));

  app.get('/api/auth/callback',
    passport.authenticate('discord', { failureRedirect: '/' }),
    (req, res) => {
      // Successful authentication
      res.redirect('/dashboard');
    }
  );
}
