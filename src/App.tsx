import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ensureSession, formatPrice, type CartItem, type ChatMessage, type Notification, type Order, type Product } from "./api";

const categories = ["All", "Fruits", "Vegetables", "Dairy", "Bakery", "Drinks", "Treats"];
const chatGreeting = "Hi there! I'm your SwiftCart shopping buddy. I can suggest quick recipes from today's groceries or help you find something fresh. What sounds good?";

function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<"cart" | "orders" | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"card" | "demo_decline">("card");
  const [loading, setLoading] = useState(true);
  const [checkingOut, setCheckingOut] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const checkoutKey = useRef<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [chatMode, setChatMode] = useState<"local" | "gemini" | null>(null);
  const [chatMessages, setChatMessages] = useState<Array<ChatMessage & { id: string }>>([
    { id: "welcome", role: "model", text: chatGreeting },
  ]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const refreshCart = useCallback(async () => {
    const result = await api.cart();
    setCart(result.items);
  }, []);

  const refreshOrders = useCallback(async () => {
    const result = await api.orders();
    setOrders(result.items);
  }, []);

  const refreshNotifications = useCallback(async () => {
    const result = await api.notifications();
    setNotifications(result.items);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await ensureSession();
      const results = await Promise.allSettled([api.products(), api.cart(), api.orders(), api.notifications()]);
      const [catalog, cartResult, orderResult, notificationResult] = results;
      if (catalog.status === "rejected") throw catalog.reason;
      setProducts(catalog.value.items);
      if (cartResult.status === "fulfilled") setCart(cartResult.value.items);
      if (orderResult.status === "fulfilled") setOrders(orderResult.value.items);
      if (notificationResult.status === "fulfilled") setNotifications(notificationResult.value.items);
      if ([cartResult, orderResult, notificationResult].some((result) => result.status === "rejected")) {
        setError("Some features are temporarily unavailable. You can still browse the catalogue.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not connect to SwiftCart.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!orders.some((order) => order.status === "PAYMENT_PENDING")) return;
    const timer = window.setInterval(() => {
      void refreshOrders().catch(() => undefined);
      void refreshNotifications().catch(() => undefined);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [orders, refreshOrders, refreshNotifications]);

  useEffect(() => {
    if (chatOpen) chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chatMessages, chatLoading, chatOpen]);

  const quantities = useMemo(() => new Map(cart.map((item) => [item.productId, item.quantity])), [cart]);
  const visibleProducts = useMemo(() => products.filter((product) => {
    const matchesCategory = category === "All" || product.category === category;
    const matchesSearch = `${product.name} ${product.description} ${product.category}`.toLowerCase().includes(search.trim().toLowerCase());
    return matchesCategory && matchesSearch;
  }), [category, products, search]);
  const cartProducts = cart.flatMap((item) => {
    const product = products.find((candidate) => candidate.id === item.productId);
    return product ? [{ ...product, quantity: item.quantity }] : [];
  });
  const cartCount = cart.reduce((total, item) => total + item.quantity, 0);
  const cartTotal = cartProducts.reduce((total, item) => total + item.priceCents * item.quantity, 0);

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2400);
  };

  const addItem = async (product: Product) => {
    setError("");
    try {
      await api.addToCart(product.id);
      await refreshCart();
      showToast(`${product.name} added to your bag`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update your cart.");
    }
  };

  const removeItem = async (productId: string) => {
    try {
      await api.removeFromCart(productId);
      await refreshCart();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update your cart.");
    }
  };

  const checkout = async (event: React.FormEvent) => {
    event.preventDefault();
    setCheckingOut(true);
    setError("");
    try {
      const idempotencyKey = checkoutKey.current ?? crypto.randomUUID();
      checkoutKey.current = idempotencyKey;
      await api.placeOrder(address, paymentMethod, idempotencyKey);
      await api.clearCart();
      checkoutKey.current = null;
      setCart([]);
      setAddress("");
      await Promise.all([refreshOrders(), refreshNotifications()]);
      showToast("Order placed — payment is processing");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not place your order.");
    } finally {
      setCheckingOut(false);
    }
  };

  const sendChatMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = chatDraft.trim();
    if (!text || chatLoading) return;
    setChatDraft("");
    setChatError("");
    const userMessage = { id: crypto.randomUUID(), role: "user" as const, text };
    const nextMessages = [...chatMessages, userMessage];
    setChatMessages(nextMessages);
    setChatLoading(true);
    try {
      await ensureSession();
      const history = nextMessages.slice(-11).map(({ role, text: messageText }) => ({ role, text: messageText }));
      const response = await api.chat(history);
      setChatMessages((current) => [...current, { id: crypto.randomUUID(), role: "model", text: response.reply }]);
      setChatMode(response.mode);
    } catch (reason) {
      setChatError(reason instanceof Error ? reason.message : "The assistant couldn't reply just now.");
    } finally {
      setChatLoading(false);
    }
  };

  const sendChatSuggestion = (text: string) => {
    setChatDraft(text);
    setChatError("");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="SwiftCart home">
          <span className="brand-mark">s</span><span>Foodie<span className="brand-dot">.</span></span>
        </a>
        <button className="location-button" type="button" aria-label="Delivery location">
          <span className="location-pin">⌖</span>
          <span className="location-copy"><small>DELIVERING TO</small><strong>Indiranagar, Bengaluru⌄</strong></span>
        </button>
        <label className="search-box">
          <span aria-hidden="true">⌕</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search for groceries..." aria-label="Search groceries" />
          <kbd>⌘ K</kbd>
        </label>
        <nav className="header-actions" aria-label="Main navigation">
          <button className="icon-button notification-trigger" type="button" aria-label="Notifications" onClick={() => setNotificationsOpen(!notificationsOpen)}>
            ♧{notifications.length > 0 && <span className="notification-dot" />}
          </button>
          <button className="orders-link" type="button" onClick={() => setPanel("orders")}>Your orders</button>
          <button className="bag-button" type="button" onClick={() => setPanel("cart")}>
            <span className="bag-icon">▱</span><span>My bag</span><span className="bag-count">{cartCount}</span>
          </button>
        </nav>
        {notificationsOpen && (
          <section className="notification-popover">
            <div className="popover-heading"><strong>Notifications</strong><button type="button" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications">×</button></div>
            {notifications.length ? notifications.slice(0, 5).map((notification) => (
              <p className="notification-item" key={notification.id}>{notification.message}</p>
            )) : <p className="empty-note">All caught up. Order updates will show here.</p>}
          </section>
        )}
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="live-dot" /> YOUR NEIGHBOURHOOD, DELIVERED</div>
            <h1>Khaana<br /><span>Mangaao</span></h1>
            <p>Everyday essentials, the good stuff, and a little something extra. At your door before the kettle boils.</p>
            <a className="hero-cta" href="#shop">Shop the good stuff <span>↗</span></a>
            <div className="hero-proof"><span className="proof-avatars">A&nbsp; M&nbsp; R</span><span><strong>4.9/5</strong> from 2,400+ happy neighbours</span></div>
          </div>
          <div className="hero-art" aria-label="Fresh oranges and lemons">
            <div className="hero-sun" />
            <div className="hero-image" />
            <div className="delivery-badge"><span>✦</span><div><strong>At your door</strong><small>in about 10 minutes</small></div></div>
            <span className="hero-sparkle sparkle-one">✳</span><span className="hero-sparkle sparkle-two">✦</span>
          </div>
          <div className="hero-index">01 <span>/</span> 03</div>
        </section>

        <section className="benefit-strip" aria-label="SwiftCart benefits">
          <div><span className="benefit-icon">↗</span><span><strong>Free delivery</strong><small>on your first order</small></span></div>
          <div><span className="benefit-icon">✳</span><span><strong>Picked with care</strong><small>freshness, always</small></span></div>
          <div><span className="benefit-icon">◷</span><span><strong>10-minute delivery</strong><small>your time matters</small></span></div>
          <div><span className="benefit-icon">♡</span><span><strong>Good for your wallet</strong><small>everyday fair prices</small></span></div>
        </section>

        <section className="shop-section" id="shop">
          <div className="section-heading">
            <div><span className="section-kicker">A LITTLE BIT OF EVERYTHING</span><h2>The good stuff <span>↘</span></h2></div>
            <a className="view-all" href="#shop">Picked fresh for you <span>✳</span></a>
          </div>
          <div className="category-row" role="tablist" aria-label="Product categories">
            {categories.map((item) => <button key={item} type="button" role="tab" aria-selected={category === item} className={category === item ? "category-chip active" : "category-chip"} onClick={() => setCategory(item)}>{item}</button>)}
          </div>

          {error && <div className="error-banner" role="alert"><span>{error}</span><button type="button" onClick={() => void load()}>Try again</button></div>}
          {loading ? <div className="loading-state"><span className="spinner" />Finding the good stuff...</div> : (
            <div className="product-grid">
              {visibleProducts.map((product) => (
                <article className="product-card" key={product.id}>
                  <div className="product-image-wrap">
                    <img src={product.imageUrl} alt={product.name} loading="lazy" />
                    {product.id === "alphonso-mango" && <span className="product-tag">IN SEASON</span>}
                    <button className="add-button" type="button" onClick={() => void addItem(product)} aria-label={`Add ${product.name} to bag`}>
                      {quantities.has(product.id) ? `+ ${quantities.get(product.id)}` : "+"}
                    </button>
                  </div>
                  <div className="product-meta"><span>{product.category.toUpperCase()}</span><span>✦ 4.9</span></div>
                  <h3>{product.name}</h3>
                  <p>{product.description}</p>
                  <div className="product-bottom"><strong>{formatPrice(product.priceCents)}</strong><span>·&nbsp; {product.stock > 30 ? "In stock" : "Going fast"}</span></div>
                </article>
              ))}
              {!visibleProducts.length && <div className="empty-products">Nothing here just yet. Try another search.</div>}
            </div>
          )}
        </section>

        <section className="closing-banner">
          <div><span className="section-kicker">THE LITTLE THINGS, TAKEN CARE OF</span><h2>Your everyday,<br />a little easier.</h2><p>Fresh picks, familiar favourites, and all the in-betweens.</p></div>
          <a href="#shop">Find your favourites <span>↗</span></a>
          <span className="closing-flower">✳</span>
        </section>
      </main>

      <footer><a className="brand footer-brand" href="#"><span className="brand-mark">s</span><span>swiftcart<span className="brand-dot">.</span></span></a><span>Good things, right on time.</span><span>Made for your neighbourhood&nbsp; ✳</span></footer>

      {chatOpen && <section className="chat-panel" role="dialog" aria-modal="false" aria-label="SwiftCart shopping assistant">
        <div className="chat-header">
          <div className="chat-avatar">s<span>✳</span></div>
          <div className="chat-header-copy"><strong>Your shopping buddy</strong><small><span className="live-dot" /> Here for the good stuff</small></div>
          <button type="button" className="chat-close" aria-label="Close chat" onClick={() => setChatOpen(false)}>×</button>
        </div>
        <div className="chat-messages" aria-live="polite">
          <div className="chat-day-label">TODAY</div>
          {chatMessages.map((message) => <div key={message.id} className={`chat-message ${message.role === "user" ? "chat-message-user" : "chat-message-assistant"}`}>
            {message.role === "model" && <span className="chat-message-avatar">s</span>}
            <p>{message.text}</p>
          </div>)}
          {chatLoading && <div className="chat-message chat-message-assistant"><span className="chat-message-avatar">s</span><p className="typing-indicator"><i /><i /><i /></p></div>}
          <div ref={chatEndRef} />
        </div>
        {chatMessages.length === 1 && <div className="chat-suggestions">
          <span>NOT SURE WHERE TO START?</span>
          <button type="button" onClick={() => sendChatSuggestion("Suggest an easy breakfast recipe")}>Easy breakfast recipe</button>
          <button type="button" onClick={() => sendChatSuggestion("Give me a quick recipe with spinach")}>Quick spinach recipe</button>
          <button type="button" onClick={() => sendChatSuggestion("What fresh fruit do you have?")}>Show me fresh fruit</button>
        </div>}
        {chatError && <p className="chat-error" role="alert">{chatError}</p>}
        {chatMode === "local" && <div className="chat-mode-note">Recipe & grocery helper · AI key optional</div>}
        <form className="chat-composer" onSubmit={(event) => void sendChatMessage(event)}>
          <input
            aria-label="Message the shopping assistant"
            autoComplete="off"
            maxLength={1000}
            placeholder="Ask for a recipe or grocery tip..."
            value={chatDraft}
            onChange={(event) => setChatDraft(event.target.value)}
          />
          <button type="submit" disabled={!chatDraft.trim() || chatLoading} aria-label="Send message">↗</button>
        </form>
        <div className="chat-disclaimer">Your friendly grocery helper · Never share payment details</div>
      </section>}
      <button
        className={`chat-launcher ${chatOpen ? "chat-launcher-open" : ""}`}
        type="button"
        aria-label={chatOpen ? "Close shopping assistant" : "Chat with your shopping assistant"}
        aria-expanded={chatOpen}
        onClick={() => setChatOpen(!chatOpen)}
      >
        {chatOpen ? <span className="chat-launcher-close">×</span> : <><span className="chat-launcher-icon">✳</span><span className="chat-launcher-label">Ask us anything</span></>}
      </button>

      {panel && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setPanel(null); }}>
        <aside className="side-panel" aria-label={panel === "cart" ? "Shopping bag" : "Your orders"}>
          <div className="panel-heading">
            <div><span className="section-kicker">{panel === "cart" ? "A FEW GOOD THINGS" : "YOUR SWIFTCART STORY"}</span><h2>{panel === "cart" ? `Your bag (${cartCount})` : "Your orders"}</h2></div>
            <button type="button" className="close-button" onClick={() => setPanel(null)} aria-label="Close panel">×</button>
          </div>
          {panel === "cart" ? (
            <>
              <div className="panel-items">
                {cartProducts.map((item) => <div className="cart-line" key={item.id}>
                  <img src={item.imageUrl} alt="" /><div className="cart-line-copy"><strong>{item.name}</strong><small>{item.quantity} × {formatPrice(item.priceCents)}</small></div>
                  <strong>{formatPrice(item.priceCents * item.quantity)}</strong><button className="remove-button" type="button" onClick={() => void removeItem(item.id)} aria-label={`Remove ${item.name}`}>×</button>
                </div>)}
                {!cartProducts.length && <div className="empty-bag"><span>✳</span><h3>Your bag's taking a breather.</h3><p>Find something lovely to bring home.</p><button type="button" className="primary-button" onClick={() => setPanel(null)}>Explore the good stuff</button></div>}
              </div>
              {cartProducts.length > 0 && <form className="checkout-form" onSubmit={(event) => void checkout(event)}>
                <label>Delivery address<input required minLength={8} maxLength={240} value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Flat, street, neighbourhood..." /></label>
                <label>Payment method<select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as "card" | "demo_decline")}><option value="card">Demo card ·•••• 4242</option><option value="demo_decline">Test a declined payment</option></select></label>
                <div className="checkout-total"><span>Subtotal</span><strong>{formatPrice(cartTotal)}</strong></div>
                <div className="checkout-total delivery-fee"><span>Delivery</span><strong>FREE</strong></div>
                <div className="checkout-total grand-total"><span>Total</span><strong>{formatPrice(cartTotal)}</strong></div>
                <button className="primary-button checkout-button" type="submit" disabled={checkingOut}>{checkingOut ? "Placing your order…" : `Place order · ${formatPrice(cartTotal)}`}</button>
                <p className="demo-caption">Demo checkout only — no real payment is collected.</p>
              </form>}
            </>
          ) : <div className="panel-items orders-list">
            {orders.map((order) => <article className="order-card" key={order.id}>
              <div className="order-card-top"><span className={`status-pill status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span><time>{new Date(order.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</time></div>
              <strong>Order #{order.id.slice(0, 8)}</strong>
              <p>{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</p>
              <div className="checkout-total"><span>Total</span><strong>{formatPrice(order.totalCents)}</strong></div>
            </article>)}
            {!orders.length && <div className="empty-bag"><span>↗</span><h3>Your next good thing is close.</h3><p>Once you place an order, we’ll keep you posted here.</p></div>}
          </div>}
        </aside>
      </div>}
      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </div>
  );
}

export default App;
