import dns from 'node:dns'
dns.setServers(['8.8.8.8', '1.1.1.1'])

import { MongoClient, ObjectId } from 'mongodb'

export const client = new MongoClient(process.env.MONGODB_URI)
const db = client.db('greenbasket')
export const users = db.collection('users')
export const stores = db.collection('stores')
export const products = db.collection('products')
export const carts = db.collection('carts')
export const orders = db.collection('orders')
export const oid = (id) => new ObjectId(String(id))
export const fail = (status, message) => Object.assign(new Error(message), { status })
