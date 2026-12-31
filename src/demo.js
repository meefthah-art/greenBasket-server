import bcrypt from 'bcryptjs'
import { client, users, stores, products } from './db.js'

const email = 'manager@greenbasket.com'

await users.updateOne(
  { email },
  { $setOnInsert: { name: 'Demo Manager', role: 'manager', active: true, password: await bcrypt.hash('Manager123', 10), createdAt: new Date() } },
  { upsert: true }
)
const manager = await users.findOne({ email })
await stores.updateOne(
  { managerId: manager._id },
  { $setOnInsert: { name: 'Green Corner', address: 'Station Road', phone: '01700000000' } },
  { upsert: true }
)
const store = await stores.findOne({ managerId: manager._id })

const items = [
  ['Miniket Rice', 'Rice and grains', '5 kg', 450, 420, 30, '🍚'],
  ['Red Lentils', 'Rice and grains', '1 kg', 140, 0, 40, '🫘'],
  ['Potato', 'Vegetables', '1 kg', 40, 35, 60, '🥔'],
  ['Tomato', 'Vegetables', '1 kg', 80, 0, 25, '🍅'],
  ['Carrot', 'Vegetables', '500 g', 45, 38, 4, '🥕'],
  ['Banana', 'Fruits', '1 dozen', 120, 0, 18, '🍌'],
  ['Apple', 'Fruits', '1 kg', 320, 290, 15, '🍎'],
  ['Milk', 'Dairy', '1 litre', 100, 0, 20, '🥛'],
  ['Eggs', 'Dairy', '12 pieces', 150, 138, 35, '🥚'],
  ['Chicken', 'Meat and fish', '1 kg', 220, 0, 12, '🍗'],
  ['Soybean Oil', 'Spices and oil', '1 litre', 190, 180, 22, '🛢️'],
  ['Biscuits', 'Snacks and drinks', '1 pack', 60, 0, 0, '🍪']
]

const picture = (icon) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#ecfccb"/><text x="50" y="68" font-size="50" text-anchor="middle">${icon}</text></svg>`)}`

for (const [name, category, unit, price, discountPrice, stock, icon] of items) {
  await products.updateOne(
    { name, storeId: store._id },
    { $setOnInsert: { description: `${name}, ${unit}, from ${store.name}.`, category, unit, price, discountPrice, finalPrice: discountPrice || price, stock, image: picture(icon), storeName: store.name, createdAt: new Date() } },
    { upsert: true }
  )
}

await client.close()
console.log('Demo products added')
