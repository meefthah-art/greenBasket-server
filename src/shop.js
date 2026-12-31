import { Router } from 'express'
import { products, stores, oid, fail } from './db.js'
import { guard } from './auth.js'

const router = Router()

const myStore = async (req) => {
  const store = await stores.findOne({ managerId: req.user._id })
  if (!store) throw fail(400, 'Create your store first')
  return store
}

const clean = (body = {}) => {
  const { name, description, category, unit, image } = body
  const price = Number(body.price)
  const discountPrice = Number(body.discountPrice) || 0
  const stock = Number(body.stock)
  if (![name, description, category, unit, image].every(Boolean)) throw fail(400, 'All fields are required')
  if (!(price > 0) || !Number.isInteger(stock) || stock < 0) throw fail(400, 'Invalid price or stock')
  if (discountPrice < 0 || discountPrice >= price) throw fail(400, 'Discount price must be lower than price')
  return { name, description, category, unit, image, price, discountPrice, stock, finalPrice: discountPrice || price }
}

router.get('/products', async (req, res) => {
  const { q, category, store, min, max, inStock, offer, sort } = req.query
  const filter = {}
  if (q) filter.name = { $regex: String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
  if (category) filter.category = String(category)
  if (store) filter.storeId = oid(store)
  if (min || max) filter.finalPrice = { $gte: Number(min) || 0, $lte: Number(max) || 1e9 }
  if (inStock === 'true') filter.stock = { $gt: 0 }
  if (offer === 'true') filter.discountPrice = { $gt: 0 }
  const page = Math.max(Math.floor(Number(req.query.page)) || 1, 1)
  const limit = Math.min(Math.max(Math.floor(Number(req.query.limit)) || 12, 1), 48)
  const order = { low: { finalPrice: 1 }, high: { finalPrice: -1 } }[sort] || { createdAt: -1 }
  const [items, total, categories] = await Promise.all([
    products.find(filter).sort({ ...order, _id: 1 }).skip((page - 1) * limit).limit(limit).toArray(),
    products.countDocuments(filter),
    products.distinct('category')
  ])
  res.json({ items, total, page, pages: Math.ceil(total / limit), categories })
})

router.get('/products/:id', async (req, res) => {
  const product = await products.findOne({ _id: oid(req.params.id) })
  if (!product) throw fail(404, 'Product not found')
  res.json({ ...product, store: await stores.findOne({ _id: product.storeId }) })
})

router.get('/stores', async (req, res) => res.json(await stores.find().toArray()))

router.post('/my-store', guard('manager'), async (req, res) => {
  const { name, address, phone } = req.body || {}
  if (!name || !address) throw fail(400, 'Store name and address are required')
  await stores.updateOne({ managerId: req.user._id }, { $set: { name, address, phone } }, { upsert: true })
  await products.updateMany({ storeId: (await myStore(req))._id }, { $set: { storeName: name } })
  res.json(await myStore(req))
})

router.get('/my-store', guard('manager'), async (req, res) => {
  const store = await myStore(req)
  res.json({ store, products: await products.find({ storeId: store._id }).toArray() })
})

router.post('/products', guard('manager'), async (req, res) => {
  const store = await myStore(req)
  const result = await products.insertOne({ ...clean(req.body), storeId: store._id, storeName: store.name, createdAt: new Date() })
  res.status(201).json({ id: result.insertedId })
})

router.put('/products/:id', guard('manager'), async (req, res) => {
  const store = await myStore(req)
  const result = await products.updateOne({ _id: oid(req.params.id), storeId: store._id }, { $set: clean(req.body) })
  if (!result.matchedCount) throw fail(404, 'Product not found')
  res.json({ message: 'Product updated' })
})

router.delete('/products/:id', guard('manager'), async (req, res) => {
  const store = await myStore(req)
  const result = await products.deleteOne({ _id: oid(req.params.id), storeId: store._id })
  if (!result.deletedCount) throw fail(404, 'Product not found')
  res.json({ message: 'Product deleted' })
})

export default router
