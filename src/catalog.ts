export const categories = [
  'Biryani',
  'Pizzas',
  'Burgers',
  'South Indian',
  'Chinese',
  'Rolls',
  'Desserts',
  'North Indian',
  'Momos',
  'Shakes',
  'Pasta',
  'Sandwiches'
]
export const areas = [
  { name: 'Koramangala', street: '5th Block, Koramangala', lat: 12.9344, lng: 77.6169 },
  { name: 'HSR Layout', street: 'Sector 6, HSR Layout', lat: 12.9182, lng: 77.6309 },
  { name: 'BTM Layout', street: '1st Stage, BTM Layout', lat: 12.9202, lng: 77.6092 },
  { name: 'Ejipura', street: 'Ejipura Main Road', lat: 12.9443, lng: 77.627 }
]
export const riderStart = { lat: 12.9291, lng: 77.6192 }

type Dish = { name: string; price: number; veg: boolean; description: string; category: number }
function dish(category: number, name: string, price: number, veg: boolean, description: string): Dish {
  return { name, price, veg, description, category }
}
export type Kitchen = {
  key: string
  name: string
  cuisines: string
  area: string
  rating: number
  time: number
  lat: number
  lng: number
  discount: number
  items: Dish[]
}

export const catalog: Kitchen[] = [
  {
    key: 'dum',
    name: 'Dum Biryani House',
    cuisines: 'Biryani, Hyderabadi, Mughlai',
    area: 'Koramangala 4th Block',
    rating: 4.6,
    time: 25,
    lat: 12.9322,
    lng: 77.6288,
    discount: 50,
    items: [
      dish(
        0,
        'Hyderabadi Chicken Biryani',
        398,
        false,
        'Dum-cooked chicken, saffron basmati and crisp onions. Served with raita.'
      ),
      dish(0, 'Paneer Dum Biryani', 338, true, 'Spiced paneer, basmati rice, mint and a side of raita.'),
      dish(
        0,
        'Gosht Biryani',
        498,
        false,
        'Slow-braised mutton layered with long-grain rice and fried onions.'
      ),
      dish(7, 'Chicken Masala', 298, false, 'Tender chicken in a slow-cooked tomato and onion gravy.')
    ]
  },
  {
    key: 'pizza',
    name: 'The Pizza Bakery',
    cuisines: 'Pizzas, Italian, Pasta',
    area: 'Koramangala 6th Block',
    rating: 4.5,
    time: 30,
    lat: 12.9401,
    lng: 77.6216,
    discount: 40,
    items: [
      dish(
        1,
        'Classic Margherita',
        395,
        true,
        'Hand-stretched 10-inch pizza with fresh mozzarella, tomato and basil.'
      ),
      dish(
        1,
        'Smoked Chicken Pizza',
        495,
        false,
        'Roasted chicken, caramelised onions, smoked cheese and oregano.'
      ),
      dish(
        1,
        'Garden Pesto Pizza',
        445,
        true,
        'Basil pesto, cherry tomatoes, peppers, olives and mozzarella.'
      ),
      dish(10, 'Penne Arrabbiata', 345, true, 'Penne tossed in a fiery tomato, chilli and garlic sauce.')
    ]
  },
  {
    key: 'stack',
    name: 'Burger District',
    cuisines: 'Burgers, American, Shakes',
    area: 'Koramangala 7th Block',
    rating: 4.4,
    time: 20,
    lat: 12.9365,
    lng: 77.6082,
    discount: 50,
    items: [
      dish(
        2,
        'Crispy Chicken Burger',
        298,
        false,
        'Crunchy chicken, cheddar, lettuce and house mayo on a toasted bun.'
      ),
      dish(
        2,
        'Double Cheese Smash',
        378,
        false,
        'Two grilled chicken patties, cheddar, pickles and smoky sauce.'
      ),
      dish(
        2,
        'Garden Crunch Burger',
        238,
        true,
        'Crispy potato patty, tomato, lettuce, cheese and mint mayo.'
      ),
      dish(
        9,
        'Strawberry Shake',
        198,
        true,
        'Strawberries blended with vanilla ice cream and chilled milk.'
      ),
      dish(
        11,
        'Grilled Club Sandwich',
        238,
        true,
        'Grilled vegetables, sliced cheddar and a herb spread on toasted bread.'
      ),
      dish(
        2,
        'Crispy Burger Combo',
        498,
        false,
        'A crispy chicken burger with fries, chicken bites, ketchup and an iced cola.'
      )
    ]
  },
  {
    key: 'tiffin',
    name: 'Udupi Tiffin Room',
    cuisines: 'South Indian, Breakfast',
    area: 'Jayanagar 9th Block',
    rating: 4.7,
    time: 22,
    lat: 12.9229,
    lng: 77.5979,
    discount: 30,
    items: [
      dish(
        3,
        'Ghee Masala Dosa',
        190,
        true,
        'Golden dosa with potato masala, fresh chutneys and sambar.'
      ),
      dish(
        3,
        'Mysore Masala Dosa',
        210,
        true,
        'A crisp dosa with a spicy red chutney spread and potato filling.'
      ),
      dish(3, 'Idli Vada Combo', 150, true, 'Two steamed idlis, a crisp medu vada and coconut chutney.'),
      dish(
        3,
        'Onion Uttapam',
        170,
        true,
        'Thick rice pancake topped with onions, chillies and coriander.'
      )
    ]
  },
  {
    key: 'tandoor',
    name: 'Punjab Junction',
    cuisines: 'North Indian, Paneer, Thalis',
    area: 'BTM Layout',
    rating: 4.3,
    time: 32,
    lat: 12.92,
    lng: 77.612,
    discount: 20,
    items: [
      dish(
        7,
        'Paneer Butter Masala',
        345,
        true,
        'Paneer in buttery tomato gravy with a swirl of cream.'
      ),
      dish(7, 'Dal Makhani', 295, true, 'Black lentils cooked overnight with butter and spices.'),
      dish(7, 'Garlic Butter Naan', 95, true, 'Tandoor-baked flatbread with garlic and coriander.'),
      dish(
        0,
        'Vegetable Biryani',
        295,
        true,
        'Seasonal vegetables and saffron rice with cucumber raita.'
      )
    ]
  },
  {
    key: 'wok',
    name: 'Wok & Co.',
    cuisines: 'Chinese, Asian, Noodles',
    area: 'HSR Layout',
    rating: 4.2,
    time: 28,
    lat: 12.918,
    lng: 77.633,
    discount: 40,
    items: [
      dish(
        4,
        'Vegetable Hakka Noodles',
        245,
        true,
        'Wok-tossed noodles with peppers, cabbage and spring onion.'
      ),
      dish(
        4,
        'Chilli Chicken Noodles',
        325,
        false,
        'Soy-glazed chicken with noodles, chillies and crunchy peppers.'
      ),
      dish(8, 'Chicken Momos', 245, false, 'Six steamed dumplings with garlic chilli chutney.'),
      dish(
        4,
        'Schezwan Fried Rice',
        235,
        true,
        'Fragrant rice, spicy chilli paste and stir-fried vegetables.'
      )
    ]
  },
  {
    key: 'wraps',
    name: 'Kathi Roll Factory',
    cuisines: 'Rolls, Wraps, Kebab',
    area: 'Koramangala 8th Block',
    rating: 4.1,
    time: 18,
    lat: 12.944,
    lng: 77.615,
    discount: 50,
    items: [
      dish(
        5,
        'Chicken Tikka Roll',
        258,
        false,
        'Charred chicken tikka, red onions and green chutney in a paratha.'
      ),
      dish(
        5,
        'Achari Paneer Roll',
        218,
        true,
        'Tangy paneer, peppers, onions and mint in a whole-wheat wrap.'
      ),
      dish(
        5,
        'Double Egg Roll',
        178,
        false,
        'A flaky paratha with two eggs, onions, lime and chaat masala.'
      ),
      dish(
        11,
        'Tandoori Paneer Sandwich',
        238,
        true,
        'Spiced paneer and melty cheese between toasted slices.'
      )
    ]
  },
  {
    key: 'cocoa',
    name: 'Cocoa & Crumb',
    cuisines: 'Desserts, Bakery, Shakes',
    area: 'Koramangala 3rd Block',
    rating: 4.8,
    time: 24,
    lat: 12.9275,
    lng: 77.6256,
    discount: 30,
    items: [
      dish(
        6,
        'Belgian Truffle Cake',
        270,
        true,
        'Eggless chocolate sponge layered with dark chocolate ganache.'
      ),
      dish(6, 'Fudge Brownie', 190, true, 'Eggless, dense dark chocolate brownie with toasted walnuts.'),
      dish(9, 'Berry Cream Shake', 250, true, 'Strawberry milkshake topped with whipped cream.'),
      dish(6, 'Chocolate Mousse', 210, true, 'Silky whipped chocolate with a dark cocoa crumble.')
    ]
  },
  {
    key: 'momo',
    name: 'Momo Street',
    cuisines: 'Momos, Tibetan, Chinese',
    area: 'Ejipura',
    rating: 4.3,
    time: 26,
    lat: 12.944,
    lng: 77.627,
    discount: 20,
    items: [
      dish(
        8,
        'Steamed Chicken Momos',
        245,
        false,
        'Six juicy chicken dumplings with a tomato and chilli dip.'
      ),
      dish(
        8,
        'Steamed Veg Momos',
        195,
        true,
        'Six cabbage, carrot and ginger dumplings with hot chutney.'
      ),
      dish(
        8,
        'Chilli Paneer Momos',
        245,
        true,
        'Pan-fried paneer dumplings tossed with peppers and chilli sauce.'
      ),
      dish(4, 'Garlic Noodles', 215, true, 'Noodles tossed with roasted garlic, scallions and sesame.')
    ]
  }
]

export function unitPrice(k: Kitchen, d: Dish) {
  return d.price * (100 - k.discount)
}
