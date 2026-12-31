import { Router } from 'express'
import { users, stores, products, orders, oid, fail } from './db.js'
import { guard } from './auth.js'

const router = Router()
const done = { $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$total', 0] }

router.get('/stats', guard(), async (req, res) => {
  const { role, _id } = req.user
  let match = { userId: _id }
  let extra = {}
  if (role === 'admin') {
    match = {}
    const [totalCustomers, totalManagers, totalStores, totalProducts] = await Promise.all([
      users.countDocuments({ role: 'customer' }), users.countDocuments({ role: 'manager' }),
      stores.countDocuments(), products.countDocuments()
    ])
    extra = { totalCustomers, totalManagers, totalStores, totalProducts }
  }
  if (role === 'manager') {
    const storeId = (await stores.findOne({ managerId: _id }))?._id ?? null
    match = { storeId, $or: [{ method: 'cod' }, { paymentStatus: 'Paid' }] }
    const [totalProducts, availableProducts, lowStock, outOfStock] = await Promise.all(
      [{}, { stock: { $gt: 0 } }, { stock: { $gt: 0, $lte: 5 } }, { stock: 0 }].map((f) => products.countDocuments({ storeId, ...f }))
    )
    extra = { totalProducts, availableProducts, lowStock, outOfStock }
  }
  const [byStatus, daily, recent] = await Promise.all([
    orders.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: done } } }]).toArray(),
    orders.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Dhaka' } }, orders: { $sum: 1 }, amount: { $sum: done } } }, { $sort: { _id: -1 } }, { $limit: 7 }]).toArray(),
    orders.find(match).sort({ createdAt: -1 }).limit(5).toArray()
  ])
  const count = (name) => byStatus.find((s) => s._id === name)?.count || 0
  res.json({
    ...extra, byStatus, daily: daily.reverse(), recent,
    totalOrders: byStatus.reduce((sum, s) => sum + s.count, 0),
    pendingOrders: count('Pending'), completedOrders: count('Delivered'), cancelledOrders: count('Cancelled'),
    totalAmount: byStatus.reduce((sum, s) => sum + s.amount, 0)
  })
})

router.get('/managers', guard('admin'), async (req, res) => {
  res.json(await users.find({ role: 'manager' }, { projection: { password: 0 } }).toArray())
})

router.patch('/managers/:id', guard('admin'), async (req, res) => {
  const result = await users.updateOne({ _id: oid(req.params.id), role: 'manager' }, { $set: { active: req.body?.active === true } })
  if (!result.matchedCount) throw fail(404, 'Manager not found')
  res.json({ message: 'Account updated' })
})

export default router
