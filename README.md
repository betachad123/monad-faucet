# Monad Testnet Refer & Earn Telegram Bot

A ready-to-run referral bot for building your Monad Testnet community. It tracks referrals using Telegram deep links and awards points. Users can also set a Monad testnet wallet address for bonus points.

## Features
- Deep-link referral links (`t.me/<yourbot>?start=<code>`)
- Auto-tracks first-join referrals, prevents self-ref
- Points system (referral joins + set wallet)
- Leaderboard and personal stats
- Admin broadcast
- SQLite database (single file)

## Commands
- `/start [ref_code]` – starts the bot (and credits referrer if any)
- `/ref` – shows your personal referral link
- `/balance` – shows your points & referrals
- `/setaddress 0x...` – save your Monad testnet wallet (+points once)
- `/broadcast <msg>` – (admin only) broadcast a message to all users

## Quick Start
1. **Create a bot** via @BotFather and copy the bot token.
2. **Download this project**, then:
   ```bash
   npm install
   cp .env.example .env
   # edit .env and paste BOT_TOKEN, set ADMIN_IDS
   npm start
   ```
3. **Share your referral link**:  
   Once the bot is running, send `/start` to it, then `/ref` to get your link.

## Monad Testnet
- Public RPC: `https://testnet-rpc.monad.xyz`
- Chain ID: `10143`

> These are pulled from the official Monad docs. If you prefer a provider (Alchemy, QuickNode, Ankr, dRPC, etc.), replace `MONAD_RPC` in your `.env`.

## Notes
- This template focuses on *off-chain* points. You can later tie on-chain actions (e.g., making a test swap) to points by verifying transactions for `users.wallet` via the RPC endpoint.
- Database lives in `data.sqlite` in the project root.
