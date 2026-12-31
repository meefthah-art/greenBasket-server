import express from 'express'
import cors from 'cors'
import auth from './src/auth.js'
import shop from './src/shop.js'
import orders from './src/orders.js'
import dashboard from './src/dashboard.js'
import ai from './src/ai.js'

const app = express()
const allowedOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

app.use(
  cors({
    origin(origin, cb) {
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        origin.endsWith('.vercel.app') ||
        origin.startsWith('http://localhost:')
      ) {
        return cb(null, true)
      }
      cb(new Error('Not allowed by CORS'))
    },
    credentials: true,
  })
)
app.use(express.json())
app.get('/', (req, res) => res.send('GreenBasket API is running'))
app.use('/api', auth, shop, ai, orders, dashboard)
app.use((req, res) => res.status(404).json({ message: 'Route not found' }))
app.use((err, req, res, next) => {
  const status = err.name === 'BSONError' ? 400 : err.status || 500
  if (status === 500) console.error(err)
  res.status(status).json({ message: status === 500 ? 'Something went wrong' : err.message })
})

if (!process.env.VERCEL) app.listen(process.env.PORT || 5000)
export default app
