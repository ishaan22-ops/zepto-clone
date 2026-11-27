const recipes = [
  {
    name: "Spinach & egg sourdough toast",
    time: "10 minutes",
    tags: ["breakfast", "brunch", "quick", "vegetarian", "savory", "spinach", "egg", "sourdough", "toast"],
    ingredients: [
      { name: "Baby spinach", productId: "baby-spinach" },
      { name: "Free-range eggs", productId: "free-range-eggs" },
      { name: "Artisan sourdough", productId: "sourdough" },
      { name: "Olive oil, salt and pepper", pantry: true },
    ],
    steps: [
      "Toast a slice of sourdough.",
      "Warm a little olive oil in a pan; wilt the spinach for 1 minute.",
      "Scramble or fry an egg, season, then serve on the toast with the spinach.",
    ],
  },
  {
    name: "Strawberry Greek-yogurt bowl",
    time: "5 minutes",
    tags: ["breakfast", "brunch", "quick", "sweet", "snack", "strawberry", "strawberries", "yogurt", "yoghurt", "healthy"],
    ingredients: [
      { name: "Greek yogurt", productId: "greek-yogurt" },
      { name: "Fresh strawberries", productId: "strawberries" },
      { name: "Honey and granola", pantry: true },
    ],
    steps: [
      "Spoon the yogurt into a bowl.",
      "Hull and halve the strawberries, then add them on top.",
      "Finish with honey and a handful of granola.",
    ],
  },
  {
    name: "Creamy mango lassi",
    time: "5 minutes",
    tags: ["drink", "drinks", "smoothie", "sweet", "mango", "mangoes", "yogurt", "yoghurt", "summer"],
    ingredients: [
      { name: "Alphonso mango", productId: "alphonso-mango" },
      { name: "Greek yogurt", productId: "greek-yogurt" },
      { name: "Farm fresh milk", productId: "whole-milk" },
      { name: "Honey and cardamom", pantry: true },
    ],
    steps: [
      "Peel and roughly chop one ripe mango.",
      "Blend the mango with ½ cup yogurt, a splash of milk, honey to taste, and a pinch of cardamom.",
      "Pour into a glass and serve chilled.",
    ],
  },
  {
    name: "Avocado & cherry tomato toast",
    time: "8 minutes",
    tags: ["lunch", "breakfast", "brunch", "quick", "vegetarian", "avocado", "tomato", "tomatoes", "sourdough", "toast"],
    ingredients: [
      { name: "Ripe avocado", productId: "avocado" },
      { name: "Cherry tomatoes", productId: "cherry-tomatoes" },
      { name: "Artisan sourdough", productId: "sourdough" },
      { name: "Lemon, olive oil, salt and pepper", pantry: true },
    ],
    steps: [
      "Toast a slice of sourdough.",
      "Mash the avocado with lemon juice, salt and pepper.",
      "Spread on the toast, top with halved cherry tomatoes and a drizzle of olive oil.",
    ],
  },
  {
    name: "Warm spinach & tomato toast",
    time: "12 minutes",
    tags: ["dinner", "lunch", "quick", "vegetarian", "spinach", "tomato", "tomatoes", "sourdough", "savory"],
    ingredients: [
      { name: "Baby spinach", productId: "baby-spinach" },
      { name: "Cherry tomatoes", productId: "cherry-tomatoes" },
      { name: "Artisan sourdough", productId: "sourdough" },
      { name: "Olive oil, garlic, salt and pepper", pantry: true },
    ],
    steps: [
      "Toast a slice of sourdough.",
      "Sizzle a little garlic in olive oil, add halved cherry tomatoes and cook until they soften.",
      "Stir in the spinach until just wilted, season, and spoon over the toast.",
    ],
  },
  {
    name: "Chocolate-dipped strawberries",
    time: "10 minutes",
    tags: ["dessert", "sweet", "snack", "treat", "chocolate", "strawberry", "strawberries"],
    ingredients: [
      { name: "Fresh strawberries", productId: "strawberries" },
      { name: "Dark chocolate", productId: "dark-chocolate" },
    ],
    steps: [
      "Wash and thoroughly dry the strawberries.",
      "Melt the chocolate gently in short bursts in the microwave, stirring between each.",
      "Dip each strawberry halfway, set on baking paper, and chill until the chocolate firms up.",
    ],
  },
];

export function localChatReply(message, products) {
  const text = message.toLowerCase();
  if (/\b(hi|hello|hey|help)\b/.test(text)) {
    return "Hi! I can suggest quick recipes, help you plan a meal, or find something in today's grocery catalogue. Try asking for a breakfast idea or a recipe with mango.";
  }
  if (/\b(cart|bag|checkout|order|delivery)\b/.test(text)) {
    return "You can add any item with the + button, then open My bag to review your order. Delivery is free in this demo, and checkout uses a simulated payment.";
  }

  if (/\b(snack|sweet|treat|something sweet)\b/.test(text)) {
    return `For a little treat, try ${formatRecipe(recipes[5], products)}`;
  }

  const asksForRecipe = /\b(recipe|recipes|cook|cooking|make|meal|breakfast|brunch|lunch|dinner|bake|dessert)\b/.test(text) ||
    (/\b(what|how|idea|suggest|using|with)\b/.test(text) && recipes.some((recipe) =>
      recipe.tags.some((tag) => text.includes(tag)),
    ));
  if (asksForRecipe) {
    return formatRecipe(selectRecipe(text), products);
  }

  const matches = products.filter((product) =>
    `${product.name} ${product.category} ${product.description}`.toLowerCase().split(/\W+/).some((word) => word.length > 3 && text.includes(word)),
  );
  if (matches.length) {
    const suggestions = matches.slice(0, 3).map((product) => `${product.name} (${formatRupees(product.priceCents)})`).join(", ");
    return `Here are a few matches from today's catalogue: ${suggestions}. You can browse them in The good stuff.`;
  }
  return "I can suggest quick recipes, breakfast and dinner ideas, or help find groceries. What ingredients or kind of meal are you in the mood for?";
}

function selectRecipe(text) {
  const scored = recipes.map((recipe, index) => {
    const score = recipe.tags.reduce((total, tag) => total + (text.includes(tag) ? tag.length > 5 ? 2 : 1 : 0), 0);
    return { recipe, score, index };
  });
  scored.sort((left, right) => right.score - left.score || left.index - right.index);
  return scored[0].recipe;
}

function formatRecipe(recipe, products) {
  const availableProducts = new Map(products.filter((product) => product.stock > 0).map((product) => [product.id, product]));
  const ingredients = recipe.ingredients.map((ingredient) => {
    if (ingredient.pantry) return `${ingredient.name} (pantry)`;
    const product = availableProducts.get(ingredient.productId);
    return product ? `${ingredient.name} (${formatRupees(product.priceCents)})` : `${ingredient.name} (not in today's catalogue)`;
  });
  const steps = recipe.steps.map((step, index) => `${index + 1}. ${step}`);
  return `${recipe.name} · ${recipe.time}\n\nYou'll need: ${ingredients.join(", ")}.\n\nHow to make it:\n${steps.join("\n")}\n\nAdd the available ingredients from The good stuff.`;
}

function formatRupees(cents) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(cents / 100);
}
