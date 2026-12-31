import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import nodemailer from 'nodemailer'
import { OAuth2Client } from 'google-auth-library'
import { users, oid, fail } from './db.js'

const router = Router()
const google = new OAuth2Client()

const session = ({ password, ...user }) => ({
  user,
  token: jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '7d' })
})

export const guard = (...roles) => async (req, res, next) => {
  let payload
  try {
    payload = jwt.verify(req.headers.authorization?.split(' ')[1], process.env.JWT_SECRET)
  } catch {
    throw fail(401, 'Please login first')
  }
  const user = await users.findOne({ _id: oid(payload.id) }, { projection: { password: 0 } })
  if (!user) throw fail(401, 'Please login first')
  if (!user.active) throw fail(403, 'Your account is deactivated')
  if (roles.length && !roles.includes(user.role)) throw fail(403, 'Access denied')
  req.user = user
  next()
}

router.post('/register', async (req, res) => {
  const { name, email, photo, password, role } = req.body || {}
  if (!name || !email || !password) throw fail(400, 'Name, email and password are required')
  if (!/^(?=.*[a-z])(?=.*[A-Z]).{6,}$/.test(password)) throw fail(400, 'Password needs 6+ characters with uppercase and lowercase')
  const mail = String(email).toLowerCase().trim()
  if (await users.findOne({ email: mail })) throw fail(409, 'Email already registered')
  await users.insertOne({ name, email: mail, photo, password: await bcrypt.hash(password, 10), role: role === 'manager' ? 'manager' : 'customer', active: true, createdAt: new Date() })
  res.status(201).json({ message: 'Registration successful' })
})

router.post('/login', async (req, res) => {
  const { email, password } = req.body || {}
  const user = await users.findOne({ email: String(email).toLowerCase().trim() })
  if (!user?.password || !(await bcrypt.compare(String(password), user.password))) throw fail(401, 'Wrong email or password')
  if (!user.active) throw fail(403, 'Your account is deactivated')
  res.json(session(user))
})

const resetKey = (user) => process.env.JWT_SECRET + (user.password || '')

router.post('/forgot-password', async (req, res) => {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) throw fail(503, 'Email service is not set up')
  const user = await users.findOne({ email: String(req.body?.email).toLowerCase().trim() })
  if (user) {
    const token = jwt.sign({ id: user._id }, resetKey(user), { expiresIn: '15m' })
    const link = `${process.env.CLIENT_URL.split(',')[0]}/reset?id=${user._id}&token=${token}`
    const mailer = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } })
    await mailer.sendMail({ from: `GreenBasket <${process.env.SMTP_USER}>`, to: user.email, subject: 'Reset your password', text: `Open this link within 15 minutes to set a new password:\n${link}` })
  }
  res.json({ message: 'If the email is registered, a reset link has been sent' })
})

router.post('/reset-password', async (req, res) => {
  const { id, token, password } = req.body || {}
  if (!/^(?=.*[a-z])(?=.*[A-Z]).{6,}$/.test(password)) throw fail(400, 'Password needs 6+ characters with uppercase and lowercase')
  const user = await users.findOne({ _id: oid(id) })
  try {
    jwt.verify(token, resetKey(user))
  } catch {
    throw fail(400, 'This link is invalid or expired')
  }
  await users.updateOne({ _id: user._id }, { $set: { password: await bcrypt.hash(password, 10) } })
  res.json({ message: 'Password changed. Please log in.' })
})

router.post('/google', async (req, res) => {
  let profile
  try {
    const ticket = await google.verifyIdToken({ idToken: req.body.credential, audience: process.env.GOOGLE_CLIENT_ID })
    profile = ticket.getPayload()
  } catch {
    throw fail(401, 'Google login failed')
  }
  const user = await users.findOneAndUpdate(
    { email: profile.email.toLowerCase() },
    { $setOnInsert: { name: profile.name, photo: profile.picture, role: 'customer', active: true, createdAt: new Date() } },
    { upsert: true, returnDocument: 'after' }
  )
  if (!user.active) throw fail(403, 'Your account is deactivated')
  res.json(session(user))
})

router.get('/me', guard(), (req, res) => res.json(req.user))

router.patch('/me', guard(), async (req, res) => {
  const { name, photo, phone, address } = req.body || {}
  const changes = JSON.parse(JSON.stringify({ name, photo, phone, address }))
  if (Object.keys(changes).length) await users.updateOne({ _id: req.user._id }, { $set: changes })
  res.json({ ...req.user, ...changes })
})

export default router
