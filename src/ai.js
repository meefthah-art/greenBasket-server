import { Router } from 'express'
import { products, fail } from './db.js'
import { guard } from './auth.js'

const router = Router()

router.post('/assistant', guard('customer'), async (req, res) => {
  const message = String(req.body?.message || '').trim().slice(0, 500)
  if (!message) throw fail(400, 'Write a message')
  const list = await products.find({}, { projection: { _id: 0, name: 1, category: 1, unit: 1, finalPrice: 1, stock: 1, storeName: 1 } }).limit(200).toArray()
  const prompt = `You are the grocery assistant of GreenBasket. Help with shopping lists, meals, units and alternatives. Recommend only in-stock items from this catalogue, prices are in BDT: ${JSON.stringify(list)}. Keep answers short and reply in the customer's language.`
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || 'gemini-flash-latest'}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: prompt }] }, contents: [{ role: 'user', parts: [{ text: message }] }] })
  })
  if (response.status === 429) throw fail(429, 'Assistant limit reached, try again shortly')
  if (!response.ok) throw fail(502, 'Assistant is unavailable')
  const data = await response.json()
  const reply = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('')
  res.json({ reply: reply || 'Sorry, I could not answer that.' })
})

export default router
