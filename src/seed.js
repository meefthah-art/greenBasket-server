import bcrypt from 'bcryptjs'
import { client, users } from './db.js'

const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD')
await users.updateOne(
  { email: ADMIN_EMAIL.toLowerCase() },
  { $set: { name: 'Admin', role: 'admin', active: true, password: await bcrypt.hash(ADMIN_PASSWORD, 10) } },
  { upsert: true }
)
await users.createIndex({ email: 1 }, { unique: true })
await client.close()
console.log('Admin ready')
