// A made-up restaurant and menu for the demo. Not a real place.

export type Diet = "veg" | "egg" | "nonveg";
export type Course = "small" | "tandoor" | "curry" | "dal" | "rice" | "bread" | "kids" | "dessert" | "drink";
export type Allergen = "nuts" | "dairy" | "gluten" | "shellfish" | "egg" | "sesame";

export interface Dish {
  id: string;
  name: string;
  course: Course;
  price: number; // in rupees, per plate
  diet: Diet;
  jain: boolean; // can be made without onion, garlic and root vegetables
  vegan: boolean;
  spice: 0 | 1 | 2 | 3;
  allergens: Allergen[];
  serves: number; // how many people one plate feeds when shared
  kid: boolean; // mild and easy for children
  desc: string;
  signature?: boolean;
}

export const RESTAURANT = {
  name: "Kesar Lantern",
  tagline: "Coastal and Deccan kitchen",
  city: "Mumbai",
  table: "Table 7",
};

export const COURSE_LABEL: Record<Course, string> = {
  small: "Small plates",
  tandoor: "From the tandoor",
  curry: "Curries",
  dal: "Dal",
  rice: "Rice",
  bread: "Breads",
  kids: "For kids",
  dessert: "Desserts",
  drink: "Drinks",
};

export const COURSE_ORDER: Course[] = ["small", "tandoor", "curry", "dal", "rice", "bread", "kids", "dessert", "drink"];

export const MENU: Dish[] = [
  // Small plates
  { id: "s1", name: "Kanda Bhaji Basket", course: "small", price: 260, diet: "veg", jain: false, vegan: true, spice: 1, allergens: [], serves: 3, kid: true, desc: "Crisp onion fritters, green chutney" },
  { id: "s2", name: "Kothimbir Vadi", course: "small", price: 280, diet: "veg", jain: true, vegan: true, spice: 1, allergens: ["sesame"], serves: 3, kid: true, desc: "Coriander and gram flour squares, tempered with sesame", signature: true },
  { id: "s3", name: "Dahi Puri", course: "small", price: 240, diet: "veg", jain: true, vegan: false, spice: 1, allergens: ["dairy", "gluten"], serves: 2, kid: true, desc: "Puffed shells, sweet curd, tamarind, sev" },
  { id: "s4", name: "Paneer Pepper Fry", course: "small", price: 380, diet: "veg", jain: true, vegan: false, spice: 2, allergens: ["dairy"], serves: 3, kid: false, desc: "Cottage cheese, crushed black pepper, curry leaf" },
  { id: "s5", name: "Corn & Cheese Croquettes", course: "small", price: 320, diet: "veg", jain: false, vegan: false, spice: 0, allergens: ["dairy", "gluten"], serves: 3, kid: true, desc: "Sweet corn, cheddar, crumb crust" },
  { id: "s6", name: "Prawn Koliwada", course: "small", price: 520, diet: "nonveg", jain: false, vegan: false, spice: 2, allergens: ["shellfish", "gluten"], serves: 3, kid: false, desc: "Fisherfolk-style batter fried prawns", signature: true },
  { id: "s7", name: "Chicken Sukka Bites", course: "small", price: 420, diet: "nonveg", jain: false, vegan: false, spice: 3, allergens: [], serves: 3, kid: false, desc: "Dry Mangalorean masala, coconut, curry leaf" },
  { id: "s8", name: "Masala Omelette Fingers", course: "small", price: 240, diet: "egg", jain: false, vegan: false, spice: 1, allergens: ["egg"], serves: 2, kid: true, desc: "Rolled omelette, green chilli, onion, ketchup" },

  // Tandoor
  { id: "t1", name: "Tandoori Broccoli", course: "tandoor", price: 360, diet: "veg", jain: true, vegan: false, spice: 1, allergens: ["dairy", "nuts"], serves: 3, kid: false, desc: "Cashew cream marinade, charred florets" },
  { id: "t2", name: "Malai Paneer Tikka", course: "tandoor", price: 420, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["dairy", "nuts"], serves: 3, kid: true, desc: "Mild, creamy, cardamom" },
  { id: "t3", name: "Achari Mushroom", course: "tandoor", price: 380, diet: "veg", jain: false, vegan: true, spice: 2, allergens: ["sesame"], serves: 3, kid: false, desc: "Pickling spices, mustard oil" },
  { id: "t4", name: "Murgh Malai Kebab", course: "tandoor", price: 460, diet: "nonveg", jain: false, vegan: false, spice: 0, allergens: ["dairy", "nuts"], serves: 3, kid: true, desc: "Mild chicken, cream cheese, cardamom" },
  { id: "t5", name: "Bombay Duck Tawa Fry", course: "tandoor", price: 480, diet: "nonveg", jain: false, vegan: false, spice: 2, allergens: [], serves: 2, kid: false, desc: "Bombil in rava crust, kokum", signature: true },
  { id: "t6", name: "Mutton Seekh", course: "tandoor", price: 540, diet: "nonveg", jain: false, vegan: false, spice: 2, allergens: [], serves: 3, kid: false, desc: "Minced lamb, mint, smoked on skewers" },

  // Curries
  { id: "c1", name: "Paneer Butter Masala", course: "curry", price: 440, diet: "veg", jain: true, vegan: false, spice: 1, allergens: ["dairy", "nuts"], serves: 3, kid: true, desc: "Tomato, butter, fenugreek" },
  { id: "c2", name: "Bharli Vangi", course: "curry", price: 380, diet: "veg", jain: false, vegan: true, spice: 2, allergens: ["nuts", "sesame"], serves: 3, kid: false, desc: "Stuffed baby brinjal, peanut and goda masala", signature: true },
  { id: "c3", name: "Kaju Matar Makhana", course: "curry", price: 420, diet: "veg", jain: true, vegan: false, spice: 1, allergens: ["nuts", "dairy"], serves: 3, kid: true, desc: "Cashew, green peas, fox nuts, white gravy" },
  { id: "c4", name: "Mixed Veg Kolhapuri", course: "curry", price: 360, diet: "veg", jain: false, vegan: true, spice: 3, allergens: ["sesame"], serves: 3, kid: false, desc: "Fiery red masala, seasonal vegetables" },
  { id: "c5", name: "Jain Tawa Sabzi", course: "curry", price: 360, diet: "veg", jain: true, vegan: true, spice: 1, allergens: [], serves: 3, kid: true, desc: "Capsicum, cabbage, peas, raw banana. No onion, garlic or roots" },
  { id: "c6", name: "Malvani Chicken", course: "curry", price: 480, diet: "nonveg", jain: false, vegan: false, spice: 3, allergens: [], serves: 3, kid: false, desc: "Coconut, roasted spice, coastal heat", signature: true },
  { id: "c7", name: "Butter Chicken", course: "curry", price: 500, diet: "nonveg", jain: false, vegan: false, spice: 1, allergens: ["dairy", "nuts"], serves: 3, kid: true, desc: "Smoky tomato, butter, cream" },
  { id: "c8", name: "Surmai Curry", course: "curry", price: 560, diet: "nonveg", jain: false, vegan: false, spice: 2, allergens: [], serves: 3, kid: false, desc: "Kingfish in kokum and coconut" },
  { id: "c9", name: "Prawn Gassi", course: "curry", price: 580, diet: "nonveg", jain: false, vegan: false, spice: 2, allergens: ["shellfish"], serves: 3, kid: false, desc: "Mangalorean coconut gravy" },
  { id: "c10", name: "Egg Curry Kolhapuri", course: "curry", price: 340, diet: "egg", jain: false, vegan: false, spice: 3, allergens: ["egg", "sesame"], serves: 3, kid: false, desc: "Boiled eggs, tambda rassa" },

  // Dal
  { id: "d1", name: "Dal Tadka", course: "dal", price: 280, diet: "veg", jain: false, vegan: true, spice: 1, allergens: [], serves: 3, kid: true, desc: "Yellow lentils, garlic and cumin tempering" },
  { id: "d2", name: "Jain Dal Fry", course: "dal", price: 280, diet: "veg", jain: true, vegan: true, spice: 1, allergens: [], serves: 3, kid: true, desc: "Yellow lentils, cumin, tomato, no onion or garlic" },
  { id: "d3", name: "Dal Makhani", course: "dal", price: 360, diet: "veg", jain: false, vegan: false, spice: 0, allergens: ["dairy"], serves: 3, kid: true, desc: "Slow-cooked black lentils, butter", signature: true },

  // Rice
  { id: "r1", name: "Steamed Basmati", course: "rice", price: 180, diet: "veg", jain: true, vegan: true, spice: 0, allergens: [], serves: 2, kid: true, desc: "Plain long-grain rice" },
  { id: "r2", name: "Jeera Rice", course: "rice", price: 220, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["dairy"], serves: 2, kid: true, desc: "Cumin, ghee" },
  { id: "r3", name: "Vegetable Dum Biryani", course: "rice", price: 380, diet: "veg", jain: false, vegan: false, spice: 2, allergens: ["dairy", "nuts"], serves: 2, kid: false, desc: "Saffron, fried onion, raita" },
  { id: "r4", name: "Chicken Dum Biryani", course: "rice", price: 460, diet: "nonveg", jain: false, vegan: false, spice: 2, allergens: ["dairy", "nuts"], serves: 2, kid: false, desc: "Saffron, mint, raita", signature: true },

  // Breads
  { id: "b1", name: "Butter Naan", course: "bread", price: 90, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["gluten", "dairy"], serves: 1, kid: true, desc: "Tandoor-baked, buttered" },
  { id: "b2", name: "Tandoori Roti", course: "bread", price: 60, diet: "veg", jain: true, vegan: true, spice: 0, allergens: ["gluten"], serves: 1, kid: true, desc: "Whole wheat" },
  { id: "b3", name: "Garlic Naan", course: "bread", price: 110, diet: "veg", jain: false, vegan: false, spice: 0, allergens: ["gluten", "dairy"], serves: 1, kid: true, desc: "Garlic, coriander, butter" },
  { id: "b4", name: "Jowar Bhakri", course: "bread", price: 80, diet: "veg", jain: true, vegan: true, spice: 0, allergens: [], serves: 1, kid: true, desc: "Gluten-free sorghum flatbread" },

  // Kids
  { id: "k1", name: "Mini Cheese Kulcha & Dal", course: "kids", price: 260, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["gluten", "dairy"], serves: 1, kid: true, desc: "Small cheese bread, mild dal, fruit" },
  { id: "k2", name: "Chicken Tikka Wrap & Fries", course: "kids", price: 280, diet: "nonveg", jain: false, vegan: false, spice: 0, allergens: ["gluten", "dairy"], serves: 1, kid: true, desc: "Mild tikka, soft wrap, fries" },

  // Desserts
  { id: "x1", name: "Gulab Jamun", course: "dessert", price: 180, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["dairy", "gluten"], serves: 2, kid: true, desc: "Two warm dumplings, rose syrup" },
  { id: "x2", name: "Kesar Phirni", course: "dessert", price: 220, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["dairy", "nuts"], serves: 1, kid: true, desc: "Saffron rice pudding in a clay pot", signature: true },
  { id: "x3", name: "Coconut Sorbet", course: "dessert", price: 200, diet: "veg", jain: true, vegan: true, spice: 0, allergens: [], serves: 1, kid: true, desc: "Tender coconut, jaggery crumble" },
  { id: "x4", name: "Chocolate Chikki Sundae", course: "dessert", price: 260, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["dairy", "nuts"], serves: 2, kid: true, desc: "Vanilla, chocolate sauce, peanut chikki" },

  // Drinks
  { id: "w1", name: "Kokum Sherbet", course: "drink", price: 140, diet: "veg", jain: true, vegan: true, spice: 0, allergens: [], serves: 1, kid: true, desc: "Tangy, cooling" },
  { id: "w2", name: "Masala Chaas", course: "drink", price: 120, diet: "veg", jain: true, vegan: false, spice: 1, allergens: ["dairy"], serves: 1, kid: true, desc: "Spiced buttermilk" },
  { id: "w3", name: "Mango Lassi", course: "drink", price: 180, diet: "veg", jain: true, vegan: false, spice: 0, allergens: ["dairy"], serves: 1, kid: true, desc: "Alphonso pulp, yoghurt" },
  { id: "w4", name: "Fresh Lime Soda", course: "drink", price: 130, diet: "veg", jain: true, vegan: true, spice: 0, allergens: [], serves: 1, kid: true, desc: "Sweet, salted or mixed" },
];

export const DISH_BY_ID: Record<string, Dish> = Object.fromEntries(MENU.map((d) => [d.id, d]));
