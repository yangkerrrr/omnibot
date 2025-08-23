# OmniBan - Unified Discord Moderation Platform

## Overview

OmniBan is a Discord moderation system that synchronizes ban and unban actions across multiple Discord servers. The platform provides a unified dashboard for server administrators to manage global moderation actions, with real-time synchronization powered by a Discord bot that automatically applies bans and unbans across all connected servers.

The system consists of a React-based dashboard for web management, a Node.js/Express backend API, and a Discord bot that handles server-side moderation commands and synchronization. Users authenticate via Discord OAuth to manage their connected servers and perform moderation actions that are automatically propagated across their server network.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend Architecture
- **React SPA**: Built with React 18, TypeScript, and Vite for fast development and hot reloading
- **UI Framework**: Utilizes shadcn/ui components with Radix UI primitives for accessible, customizable interface elements
- **Styling**: Tailwind CSS with custom Discord-themed color variables and responsive design
- **State Management**: TanStack Query for server state management and caching, with React Context for authentication state
- **Routing**: Wouter for lightweight client-side routing
- **Form Handling**: React Hook Form with Zod validation for type-safe form management

### Backend Architecture
- **Node.js/Express**: RESTful API server with middleware for logging, error handling, and request parsing
- **TypeScript**: Full type safety across the entire stack with shared schema definitions
- **Database Layer**: Drizzle ORM with PostgreSQL (Neon serverless) for type-safe database operations
- **Session Management**: Express sessions with PostgreSQL session store for persistent user authentication
- **Development Setup**: Vite middleware integration for seamless development experience

### Authentication & Authorization
- **Discord OAuth 2.0**: Passport.js strategy for Discord authentication with guild permissions scope
- **Session-based Auth**: Secure session management with HTTP-only cookies
- **Permission System**: Server ownership validation and role-based access control
- **Token Management**: Automatic refresh token handling for long-lived Discord API access

### Discord Bot Integration
- **Bot Commands**: Slash commands for ban, unban, and sync operations with permission checks
- **Event Handling**: Guild join/leave events for automatic server discovery and ban synchronization
- **Real-time Sync**: Automatic propagation of moderation actions across all connected servers
- **Error Handling**: Comprehensive error tracking and retry mechanisms for failed synchronization attempts

### Database Schema
- **Users Table**: Discord user profiles with OAuth tokens and metadata
- **Servers Table**: Connected Discord servers with owner relationships and connection status
- **Bans Table**: Global ban records with moderator information and active status
- **Ban Syncs Table**: Synchronization tracking with status and error logging
- **Audit Logs Table**: Complete activity history for compliance and monitoring

### Moderation System
- **Global Bans**: Single action applies bans across all connected servers with automatic synchronization
- **Sync Tracking**: Detailed logging of synchronization success/failure with error reporting
- **Audit Trail**: Complete moderation history with timestamps, moderators, and action details
- **Dashboard Analytics**: Real-time statistics on server count, active bans, and sync performance

## External Dependencies

### Core Infrastructure
- **Neon Database**: Serverless PostgreSQL for scalable data persistence
- **Discord API**: Official Discord.js library for bot functionality and OAuth integration
- **Replit Platform**: Development and hosting environment with built-in secrets management

### Key Libraries
- **Database**: Drizzle ORM with Neon serverless adapter for type-safe database operations
- **Authentication**: Passport.js with Discord strategy for OAuth flow management
- **UI Components**: Radix UI primitives with shadcn/ui for accessible interface components
- **Validation**: Zod for runtime type checking and form validation
- **HTTP Client**: TanStack Query for intelligent data fetching and caching

### Development Tools
- **TypeScript**: Full-stack type safety with shared schema definitions
- **Vite**: Fast build tool with hot module replacement for development
- **Tailwind CSS**: Utility-first CSS framework with custom theming
- **ESBuild**: Fast JavaScript bundler for production builds