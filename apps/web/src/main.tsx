import { Chat } from "./Chat.js";
import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
} from "@tanstack/react-query";
import {
  cities,
  allergens,
  diets,
  type Profile,
  type Results,
} from "@twiggy/shared";
import "./style.css";
const cache = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
async function request<T>(
  path: string,
  body?: object,
  method = "POST",
): Promise<T> {
  const response = await fetch(
    "/api/" + path,
    body
      ? {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (response.status === 401 && path === "profile" && !body)
    return undefined as T;
  const data = await response.json();
  if (!response.ok)
    throw Error(data.message || data.error || "Please try again.");
  return data;
}
function fields(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return new FormData(e.currentTarget);
}
function Login() {
  const [signup, toggle] = useState(true);
  const auth = useMutation({
    mutationFn: (body: object) =>
      request("auth/" + (signup ? "sign-up" : "sign-in") + "/email", body),
    onSuccess: () => cache.invalidateQueries({ queryKey: ["profile"] }),
  });
  return (
    <main className="entry">
      <section className="hero">
        <small>01 / DISCOVER</small>
        <h1>
          Food that
          <br />
          fits <em>you.</em>
        </h1>
        <p>Find dishes near you that match your diet, allergies and budget.</p>
        <div className="art" aria-hidden="true">
          <svg viewBox="0 0 380 188" fill="none">
            <g stroke="#ffbc68" strokeWidth="6" strokeLinecap="round">
              <path d="M138 55q-17-12 0-26t0-25M176 55q-17-12 0-26t0-25" />
              <path d="M236 83L320 10M255 85l84-58" />
            </g>
            <ellipse cx="190" cy="94" rx="123" ry="26" fill="#f9e2c1" />
            <ellipse cx="190" cy="97" rx="113" ry="19" fill="#ff764c" />
            <path
              d="M105 91q4-47 45-19q-4 31-45 19M180 94q7-41 55-39q-6 41-55 39"
              fill="#a8da90"
            />
            <path
              d="M145 93l9-33 34 9-9 33zM225 97l-5-27 32-6 6 27z"
              fill="#ffcf70"
            />
            <path d="M67 94a129 98 0 00246 0q-123 49-246 0" fill="#a8da90" />
            <path
              d="M126 132q45 47 132 1"
              stroke="#22372f"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </section>
      <form
        className="panel"
        onSubmit={(e) => auth.mutate(Object.fromEntries(fields(e)))}
      >
        <h2>{signup ? "Create your account" : "Welcome back"}</h2>
        {signup && (
          <label>
            Name
            <input required name="name" autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            placeholder="At least 10 characters"
            minLength={10}
            required
          />
        </label>
        {auth.error && <strong role="alert">{auth.error.message}</strong>}
        <button disabled={auth.isPending}>
          {signup ? "Create account" : "Sign in"}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            auth.reset();
            toggle(!signup);
          }}
        >
          {signup
            ? "Already registered? Sign in"
            : "New here? Create an account"}
        </button>
      </form>
    </main>
  );
}
function Preferences({ p, close }: { p: Profile | null; close: () => void }) {
  const save = useMutation({
    mutationFn: (body: object) => request("profile", body, "PUT"),
    onSuccess: (data) => {
      cache.removeQueries({ queryKey: ["dishes"] });
      cache.setQueryData(["profile"], data);
      close();
    },
  });
  return (
    <form
      className="panel prefs"
      onSubmit={(e) => {
        const f = fields(e);
        save.mutate({
          ...Object.fromEntries(f),
          allergens: f.getAll("allergens"),
          budget: Number(f.get("budget")),
          lat: f.get("lat") ? Number(f.get("lat")) : null,
          lng: f.get("lng") ? Number(f.get("lng")) : null,
        });
      }}
    >
      <h2>Your food preferences</h2>
      <div className="pair">
        <label>
          City
          <select name="city" defaultValue={p?.city}>
            {cities.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select name="diet" defaultValue={p?.diet}>
            {diets.map((c) => (
              <option key={c} value={c}>
                {c === "nonveg" ? "Non-veg" : c[0].toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Delivery address
        <input
          name="address"
          required
          maxLength={300}
          defaultValue={p?.address}
        />
      </label>
      <details>
        <summary>Optional location for ETA</summary>
        <div className="pair">
          {(["lat", "lng"] as const).map((k) => (
            <label key={k}>
              {k === "lat" ? "Latitude" : "Longitude"}
              <input
                type="number"
                step="any"
                name={k}
                defaultValue={p?.[k] ?? ""}
              />
            </label>
          ))}
        </div>
      </details>
      <label>
        Default budget (₹)
        <input
          type="number"
          name="budget"
          min="1"
          max="1000000"
          required
          defaultValue={p?.budget ?? 500}
        />
      </label>
      <fieldset>
        <legend>Allergens to exclude</legend>
        {allergens.map((a) => (
          <label key={a}>
            <input
              name="allergens"
              type="checkbox"
              value={a}
              defaultChecked={p?.allergens.includes(a)}
            />
            {a.replace("_", " ")}
          </label>
        ))}
      </fieldset>
      {save.error && (
        <strong role="alert">
          {save.error.message}. For location, enter both coordinates or leave
          both blank.
        </strong>
      )}
      <button disabled={save.isPending}>Save preferences</button>
      {p && (
        <button type="button" className="link" onClick={close}>
          Cancel
        </button>
      )}
    </form>
  );
}
import type { Cart, Preview, Placement, Order } from "@twiggy/shared";
function useBasket() {
  const [open, show] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [second, setSecond] = useState<string>();
  const [error, fail] = useState("");
  const [invite, setInvite] = useState("");
  const cart = useQuery({
    queryKey: ["cart"],
    queryFn: () => request<Cart>("cart"),
    refetchInterval: open ? 5000 : false,
  });
  const orders = useQuery({
    queryKey: ["orders"],
    queryFn: () => request<Order[]>("orders"),
    refetchInterval: open ? 5000 : false,
  });
  useEffect(() => {
    if (cart.data && !cart.data.items.length) setInvite("");
  }, [cart.data?.items.length]);
  function reset() {
    setPreview(undefined);
    setSecond(undefined);
  }
  const action = useMutation({
    mutationFn: async (fn: () => Promise<void>) => {
      fail("");
      await fn();
    },
    onError: (e) => {
      fail(e.message.replaceAll("_", " ").toLowerCase());
      reset();
      void cart.refetch();
      void orders.refetch();
    },
  });
  function change(dishId: string, quantity: number) {
    show(true);
    action.mutate(async () => {
      reset();
      const next = await request<Cart>(
        "cart/items/" + dishId,
        { quantity, version: cart.data?.version },
        "PUT",
      );
      cache.setQueryData(["cart"], next);
    });
  }
  function confirm() {
    if (!preview) return;
    action.mutate(async () => {
      const result = await request<Placement>("orders", {
        confirmationId: preview.confirmationId,
        secondConfirmationId: second,
      });
      if (result.secondConfirmationId) {
        setSecond(result.secondConfirmationId);
        return;
      }
      reset();
      await Promise.all([cart.refetch(), orders.refetch()]);
    });
  }
  const data = preview ?? cart.data;
  const busy = action.isPending;
  const count = cart.data?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const panel = (
    <section className="basket">
      <button
        className="basketToggle"
        aria-expanded={open}
        onClick={() => show(!open)}
      >
        Cart ({count}) · ₹{cart.data?.total ?? 0} {open ? "↑" : "↓"}
      </button>
      {open && (
        <div className="tray">
          <h2>{preview ? "Review your order" : "Your cart"}</h2>
          {(error || cart.error || orders.error) && (
            <strong role="alert">
              {error || cart.error?.message || orders.error?.message}
            </strong>
          )}
          {data?.items.length === 0 && <p>Your cart is empty.</p>}
          {data?.items.map((i) => (
            <div className="line" key={i.dishId}>
              <span>
                {i.name}
                <br />₹{i.price} × {i.quantity}
              </span>
              {!preview && (
                <div>
                  <button
                    aria-label={"Decrease " + i.name}
                    disabled={busy}
                    onClick={() => change(i.dishId, i.quantity - 1)}
                  >
                    −
                  </button>
                  <button
                    aria-label={"Increase " + i.name}
                    disabled={busy || i.quantity >= 99}
                    onClick={() => change(i.dishId, i.quantity + 1)}
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          ))}
          {!!data?.items.length && (
            <>
              <h3>Total ₹{data.total}</h3>
              {!preview && (
                <div className="groupShare">
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() =>
                      action.mutate(async () => {
                        const result = await request<{ token: string }>(
                          "cart/share",
                          {},
                        );
                        setInvite(location.origin + "/#group=" + result.token);
                      })
                    }
                  >
                    {invite ? "Generate new invite" : "Invite friends"}
                  </button>
                  {invite && (
                    <>
                      <label>
                        Share this link with signed-in friends in your city
                        (valid for one hour)
                        <input
                          aria-label="Group order link"
                          readOnly
                          value={invite}
                          onFocus={(e) => e.target.select()}
                        />
                      </label>
                      <button
                        className="link"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(invite)
                            .catch(() =>
                              fail("Select and copy the invite link."),
                            )
                        }
                      >
                        Copy link
                      </button>
                    </>
                  )}
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() =>
                      action.mutate(async () => {
                        await request("cart/share", {}, "DELETE");
                        setInvite("");
                      })
                    }
                  >
                    Close group
                  </button>
                </div>
              )}
              {preview ? (
                <>
                  <p>
                    Valid until{" "}
                    {new Date(preview.expiresAt).toLocaleTimeString()}.{" "}
                    {second
                      ? "This exceeds ₹2,000. Confirm again to place the order."
                      : "Place this simulated order?"}
                  </p>
                  {cart.data?.version !== preview.version && (
                    <p role="status">
                      Your cart changed. Return to the cart and preview again.
                    </p>
                  )}
                  <button
                    disabled={busy || cart.data?.version !== preview.version}
                    onClick={confirm}
                  >
                    {second ? "Yes, confirm again" : "Yes, place order"}
                  </button>
                  <button className="link" disabled={busy} onClick={reset}>
                    Back to cart
                  </button>
                </>
              ) : (
                <button
                  disabled={busy}
                  onClick={() =>
                    action.mutate(async () =>
                      setPreview(await request<Preview>("previews", {})),
                    )
                  }
                >
                  Preview order
                </button>
              )}
            </>
          )}
          {!!orders.data?.length && <h3>Recent orders</h3>}
          {orders.data?.map((o) => (
            <div className="line" key={o.orderId}>
              <span>
                ₹{o.total} · {o.status.replaceAll("_", " ")}
                <br />
                <small>#{o.orderId.slice(0, 8)}</small>
              </span>
              {o.canCancel && (
                <button
                  disabled={busy}
                  className="link"
                  onClick={() =>
                    action.mutate(async () => {
                      await request("orders/" + o.orderId + "/cancel", {});
                      await orders.refetch();
                    })
                  }
                >
                  Cancel order
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
  return {
    panel,
    latest: orders.data?.[0],
    add: (id: string) =>
      change(
        id,
        (cart.data?.items.find((i) => i.dishId === id)?.quantity ?? 0) + 1,
      ),
    busy: busy || cart.isPending || !!cart.error,
  };
}
function Discover({ p }: { p: Profile }) {
  const basket = useBasket();
  const [filters, set] = useState("");
  const [offset, page] = useState(0);
  const { data, isPending, error } = useQuery({
    queryKey: ["dishes", p, filters, offset],
    queryFn: () => request<Results>("dishes?offset=" + offset + "&" + filters),
  });
  return (
    <main>
      {basket.panel}
      <small>
        {p.city} • {p.diet} • ₹{p.budget} budget
      </small>
      <h1>
        What's <em>cooking?</em>
      </h1>
      <Chat order={basket.latest} />
      <form
        className="filters"
        onSubmit={(e) => {
          const params = new URLSearchParams();
          fields(e).forEach((v, k) => {
            if (v) params.set(k, String(v));
          });
          set(params.toString());
          page(0);
        }}
      >
        <label>
          Search
          <input
            name="query"
            placeholder="Paneer, biryani or a restaurant"
            maxLength={90}
          />
        </label>
        <label>
          Under ₹
          <input
            name="priceBelowRupees"
            type="number"
            min="1"
            placeholder="Any"
          />
        </label>
        <label>
          Within minutes
          <input
            name="maxEtaMinutes"
            type="number"
            min="1"
            max="1440"
            placeholder="Any"
          />
        </label>
        <label>
          Spice
          <select name="minSpice">
            <option value="0">Any</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}+
              </option>
            ))}
          </select>
        </label>
        <button>Search</button>
      </form>
      {isPending ? (
        <p>Finding dishes…</p>
      ) : error ? (
        <strong role="alert">{error.message}</strong>
      ) : (
        <>
          <p>
            {data.estimatedLocation
              ? "ETAs use a city estimate. Add coordinates in Preferences for a closer estimate."
              : "ETAs use your saved coordinates."}
          </p>
          {!data.items.length && <h2>No matches. Try a broader search.</h2>}
          <div className="grid">
            {data.items.map((d) => (
              <article key={d.dishId}>
                <small>
                  {d.cuisine} · {d.vegType}
                </small>
                <h3>{d.dish}</h3>
                <div>
                  {d.restaurant} · ★ {d.rating}
                </div>
                <p>
                  Spice {d.spice}/5 ·{" "}
                  {d.allergens.length
                    ? "Contains " + d.allergens.join(", ").replaceAll("_", " ")
                    : "No listed allergens"}
                </p>
                <footer>
                  <b>₹{d.price}</b>~{d.eta} min{" "}
                  <button
                    disabled={basket.busy}
                    onClick={() => basket.add(d.dishId)}
                  >
                    Add
                  </button>
                </footer>
              </article>
            ))}
          </div>
          <footer>
            <button disabled={!offset} onClick={() => page(offset - 12)}>
              Previous
            </button>
            <span>Page {1 + offset / 12}</span>
            <button
              disabled={data.nextOffset === null}
              onClick={() => page(data.nextOffset!)}
            >
              Next
            </button>
          </footer>
        </>
      )}
    </main>
  );
}
function GroupOrder({ token, exit }: { token: string; exit: () => void }) {
  const query = useQuery({
    queryKey: ["group", token],
    queryFn: () =>
      request<{ cart: Cart; menu: Results["items"] }>("groups/menu", { token }),
    refetchInterval: 5000,
  });
  const add = useMutation({
    mutationFn: (dishId: string) =>
      request("groups/add", {
        token,
        dishId,
        version: query.data!.cart.version,
      }),
    onSettled: () => query.refetch(),
  });
  return (
    <main>
      <button className="link" onClick={exit}>
        ← My own order
      </button>
      <h1>
        Group <em>order</em>
      </h1>
      <p>
        Add a serving to the shared cart. The host reviews and places the order.
      </p>
      {query.isPending ? (
        <p>Opening invite…</p>
      ) : query.error ? (
        <p role="alert">
          This group is unavailable, expired, or in a different city.
        </p>
      ) : (
        query.data && (
          <>
            <section className="panel">
              <h2>Shared cart · ₹{query.data.cart.total}</h2>
              {query.data.cart.items.map((item) => (
                <div className="line" key={item.dishId}>
                  <span>
                    {item.name} × {item.quantity}
                  </span>
                  <b>₹{item.price * item.quantity}</b>
                </div>
              ))}
            </section>
            <h2>Available dishes</h2>
            {add.error && (
              <p role="alert">
                {add.error.message.replaceAll("_", " ")}. Refresh and try
                another item.
              </p>
            )}
            {add.isSuccess && <p role="status">Added to the group cart.</p>}
            {!query.data.menu.length && (
              <p>
                No more dishes match the shared budget and your preferences.
              </p>
            )}
            <div className="grid">
              {query.data.menu.map((d) => (
                <article key={d.dishId}>
                  <small>
                    {d.cuisine} · {d.vegType}
                  </small>
                  <h3>{d.dish}</h3>
                  <div>{d.restaurant}</div>
                  <p>
                    {d.allergens.length
                      ? "Contains " + d.allergens.join(", ")
                      : "No listed allergens"}
                  </p>
                  <footer>
                    <b>₹{d.price}</b>
                    <button
                      disabled={add.isPending}
                      onClick={() => add.mutate(d.dishId)}
                    >
                      Add to group
                    </button>
                  </footer>
                </article>
              ))}
            </div>
          </>
        )
      )}
    </main>
  );
}
function App() {
  const [group, setGroup] = useState(
    () => location.hash.match(/^#group=([A-Za-z0-9_-]{43})$/)?.[1],
  );
  useEffect(() => {
    const change = () =>
      setGroup(location.hash.match(/^#group=([A-Za-z0-9_-]{43})$/)?.[1]);
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  function exitGroup() {
    history.replaceState(null, "", location.pathname + location.search);
    setGroup(undefined);
  }
  const [edit, set] = useState(false);
  const { data, isPending, error } = useQuery({
    queryKey: ["profile"],
    queryFn: async () =>
      (await request<{ profile: Profile | null } | undefined>("profile")) ??
      null,
  });
  const logout = useMutation({
    mutationFn: () => request("auth/sign-out", {}),
    onSuccess: () => {
      set(false);
      sessionStorage.removeItem("genie-turn");
      cache.clear();
      cache.setQueryData(["profile"], null);
    },
  });
  return (
    <>
      <header>
        <b>
          ✦ Twiggy <em>Genie</em>
        </b>
        {data && (
          <nav>
            {data.profile && !edit && (
              <button className="link" onClick={() => set(true)}>
                Preferences
              </button>
            )}
            <button className="link" onClick={() => logout.mutate()}>
              Sign out
            </button>
          </nav>
        )}
      </header>
      {logout.error && <strong>{logout.error.message}</strong>}
      {isPending ? (
        <p>Loading…</p>
      ) : error ? (
        <strong>{error.message}</strong>
      ) : !data ? (
        <Login />
      ) : edit || !data.profile ? (
        <Preferences p={data.profile} close={() => set(false)} />
      ) : group ? (
        <GroupOrder token={group} exit={exitGroup} />
      ) : (
        <Discover p={data.profile} />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <App />
  </QueryClientProvider>,
);
