import { tmdb, tmdbConfigured, imageUrl, titleOf, yearOf, mediaTypeOf } from "./services/tmdb.js";
import { getSupabase } from "./services/supabase.js";
import { getWatchlist, toggleSaved } from "./services/library.js";
import { mountFlexCarousel } from "./components/flex-carousel.js";

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = {
  selected: null,
  featured: null,
  page: "home",
  catalogType: "movie",
  catalogPage: 1,
  catalogTotalPages: 1,
  catalogResults: [],
  searchTerm: "",
  user: null,
  authMode: "signin"
};
let toastTimer;
let catalogLoading = false;
let catalogRequestId = 0;
let genreRequestId = 0;
let soundtrackRequestId = 0;
const carouselTrailerCache = new Map();
const carouselTrailerCleanups = new WeakMap();
let activeCarouselTrailerStop = null;
const southIndianLanguages = "ta|ml|te|kn";

const pageIds = {
  home: "homePage",
  movies: "catalogPage",
  tv: "catalogPage",
  search: "searchPage",
  watchlist: "libraryPage",
  ratings: "ratingsPage",
  people: "peoplePage",
  detail: "detailPage"
};

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function yearText(item) {
  return yearOf(item) || "Year unknown";
}

function toast(message) {
  const element = $("#toast");
  if (!element) return;
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("show"), 3200);
}

function showError(container, error, prefix = "Unable to load titles.") {
  if (!container) return;
  const message = error instanceof Error ? error.message : String(error || prefix);
  container.innerHTML = `<p class="empty-state" role="status">${escapeHtml(prefix)} ${escapeHtml(message)}</p>`;
}

function navigate(page, { updateHash = true } = {}) {
  if (page !== "home") activeCarouselTrailerStop?.();
  const pageId = pageIds[page] || pageIds.home;
  state.page = pageIds[page] ? page : "home";
  $$(".page").forEach(section => section.classList.toggle("active", section.id === pageId));
  $$("[data-page]").forEach(link => {
    const active = link.dataset.page === state.page ||
      (state.page === "movies" && link.dataset.page === "movies") ||
      (state.page === "tv" && link.dataset.page === "tv");
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  const mobileTabs = $$(".mobile-nav [data-page]");
  const activeTab = mobileTabs.findIndex(link => link.dataset.page === state.page);
  $(".mobile-nav")?.style.setProperty("--active-index", String(Math.max(0, activeTab)));
  const labels = {
    home: "OVERVIEW",
    movies: "FILMS",
    tv: "SERIES",
    search: "SEARCH",
    watchlist: "MY LIST",
    ratings: "YOUR RATINGS",
    people: "PEOPLE",
    detail: "FEATURE"
  };
  const sectionLabel = $("#currentSection");
  if (sectionLabel) sectionLabel.textContent = labels[state.page] || "OVERVIEW";
  if (updateHash && location.hash !== `#${state.page}`) {
    history.pushState(null, "", `#${state.page}`);
  }
  observeEditorialElements(document.getElementById(pageId));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderPosterCards(items = [], { useBackdrops = false, showTrailerButton = false } = {}) {
  return items.filter(item => item && item.id && item.media_type !== "person")
    .map(item => {
      const type = mediaTypeOf(item);
      const image = useBackdrops
        ? imageUrl(item.backdrop_path || item.poster_path, "w780")
        : imageUrl(item.poster_path);
      const title = titleOf(item);
      return `
        <article class="poster-card" data-id="${Number(item.id)}" data-type="${type}" tabindex="0">
          <div class="poster-wrap">
            <img loading="lazy" src="${image || "https://placehold.co/500x750/e2ddd1/777?text=No+Poster"}" alt="${escapeHtml(title)} ${useBackdrops ? "backdrop" : "poster"}">
            <span class="poster-rating">★ ${Number(item.vote_average || 0).toFixed(1)}</span>
            ${showTrailerButton ? `<button class="play-trailer" type="button" aria-label="Play ${escapeHtml(title)} trailer">▶ <span>Play trailer</span></button>` : ""}
            <button class="save-quick" type="button" aria-label="Save ${escapeHtml(title)}" title="Add to watchlist">♡</button>
          </div>
          <div class="poster-info">
            <strong>${escapeHtml(title)}</strong>
            <small>${escapeHtml(yearText(item))}${type === "tv" ? " · Series" : ""}</small>
          </div>
        </article>`;
    }).join("");
}

function renderPeopleCards(items = []) {
  return items.filter(person => person && person.id).map(person => `
    <article class="poster-card person-card" data-person="${Number(person.id)}" tabindex="0">
      <div class="poster-wrap">
        <img loading="lazy" src="${imageUrl(person.profile_path, "w500") || "https://placehold.co/500x750/e2ddd1/777?text=No+Portrait"}" alt="${escapeHtml(person.name)}">
      </div>
      <div class="poster-info">
        <strong>${escapeHtml(person.name)}</strong>
        <small>${escapeHtml(person.known_for_department || "Filmmaker")}</small>
      </div>
    </article>`).join("");
}

function renderCollection(container, items, type) {
  if (!container) return;
  if (type === "people") {
    container.innerHTML = renderPeopleCards(items) || `<p class="empty-state">No people found in this collection.</p>`;
    return;
  }
  const cardsMarkup = renderPosterCards(items, { useBackdrops: true, showTrailerButton: true });
  const label = container.id === "trendingRow"
    ? "Trending films and series"
    : container.id === "popularTv"
      ? "Popular television series"
      : "Popular films";
  carouselTrailerCleanups.get(container)?.();
  const trailerPreview = cardsMarkup ? setupCarouselTrailerPreview(container) : null;
  if (trailerPreview) carouselTrailerCleanups.set(container, trailerPreview.cleanup);

  mountFlexCarousel(container, cardsMarkup, {
    label,
    onSelect: card => void openDetails(Number(card.dataset.id), card.dataset.type || "movie")
  });
}

function setupCarouselTrailerPreview(container) {
  let selectedCard = null;
  let isVisible = false;
  let requestVersion = 0;

  const clearPreview = () => {
    requestVersion += 1;
    container.querySelectorAll(".homepage-trailer-frame").forEach(frame => frame.remove());
    container.querySelectorAll(".poster-wrap.has-trailer-preview")
      .forEach(wrapper => wrapper.classList.remove("has-trailer-preview"));
  };

  const loadActivePreview = async () => {
    if (!selectedCard || !isVisible || document.hidden) return;

    const card = selectedCard;
    const id = Number(card.dataset.id);
    const type = card.dataset.type === "tv" ? "tv" : "movie";
    if (!Number.isSafeInteger(id) || id <= 0) return;

    const version = requestVersion;
    const key = `${type}:${id}`;
    let trailerPromise = carouselTrailerCache.get(key);
    if (!trailerPromise) {
      trailerPromise = tmdb(`/${type}/${id}`, {
        language: "en-US",
        append_to_response: "videos"
      }).then(data => findTrailer(data.videos?.results || []))
        .catch(error => {
          carouselTrailerCache.delete(key);
          console.warn(`Could not load trailer preview for ${titleOf({ title: card.querySelector(".poster-info strong")?.textContent })}.`, error);
          return null;
        });
      carouselTrailerCache.set(key, trailerPromise);
    }

    const trailer = await trailerPromise;
    if (!trailer || version !== requestVersion || selectedCard !== card ||
        !isVisible || document.hidden || !card.isConnected) return;

    const wrapper = card.querySelector(".poster-wrap");
    if (!wrapper || wrapper.querySelector(".homepage-trailer-frame")) return;

    const frame = document.createElement("iframe");
    frame.className = "homepage-trailer-frame";
    frame.src = trailerEmbedUrl(trailer);
    frame.title = `${card.querySelector(".poster-info strong")?.textContent || "Title"} trailer preview`;
    frame.allow = "autoplay; encrypted-media; picture-in-picture";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.addEventListener("load", () => {
      if (version === requestVersion && selectedCard === card && isVisible) {
        frame.classList.add("is-loaded");
      }
    }, { once: true });

    wrapper.classList.add("has-trailer-preview");
    wrapper.prepend(frame);
  };

  const stopPreview = () => {
    selectedCard = null;
    clearPreview();
    if (activeCarouselTrailerStop === stopPreview) activeCarouselTrailerStop = null;
  };

  const onTrailerClick = event => {
    const button = event.target.closest(".play-trailer");
    if (!button || !container.contains(button)) return;
    event.preventDefault();
    event.stopPropagation();
    const card = button.closest(".poster-card");
    if (!card) return;
    if (selectedCard === card) {
      stopPreview();
      return;
    }
    activeCarouselTrailerStop?.();
    selectedCard = card;
    clearPreview();
    activeCarouselTrailerStop = stopPreview;
    void loadActivePreview();
  };

  const onVisibilityChange = () => {
    if (document.hidden) stopPreview();
  };

  const observer = "IntersectionObserver" in window
    ? new IntersectionObserver(entries => {
        const nextVisibility = Boolean(entries[0]?.isIntersecting);
        if (nextVisibility === isVisible) return;
        isVisible = nextVisibility;
        if (isVisible) void loadActivePreview();
        else stopPreview();
      }, { threshold: 0.1 })
    : null;

  observer?.observe(container);
  if (!observer) {
    const rect = container.getBoundingClientRect();
    isVisible = rect.bottom > 0 && rect.top < window.innerHeight;
  }
  container.addEventListener("click", onTrailerClick);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    cleanup() {
      observer?.disconnect();
      container.removeEventListener("click", onTrailerClick);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stopPreview();
    }
  };
}

async function loadHome() {
  const requests = [
    { selector: "#trendingRow", path: "/trending/all/week" },
    {
      selector: "#popularMovies",
      path: "/discover/movie",
      params: { with_original_language: southIndianLanguages, sort_by: "popularity.desc" }
    },
    { selector: "#popularTv", path: "/tv/popular" }
  ];
  await Promise.all(requests.map(async request => {
    const container = $(request.selector);
    try {
      const data = await tmdb(request.path, { language: "en-US", ...request.params });
      renderCollection(container, data.results || []);
      if (request.path === "/trending/all/week" && data.results?.length) {
        state.featured = data.results.find(item => item.backdrop_path) || data.results[0];
        updateHero(state.featured);
      }
    } catch (error) {
      showError(container, error, "Could not connect to TMDB.");
    }
  }));
}

function updateHero(item) {
  if (!item) return;
  const backdrop = imageUrl(item.backdrop_path, "original");
  const title = titleOf(item);
  const backdropElement = $("#heroBackdrop");
  if (backdropElement && backdrop) backdropElement.style.backgroundImage = `url("${backdrop}")`;
  const posterElement = $("#heroPoster");
  const poster = imageUrl(item.poster_path);
  const artwork = $("#heroArtwork");
  if (artwork) artwork.hidden = !poster;
  if (posterElement) {
    posterElement.hidden = !poster;
    if (poster) {
      posterElement.src = poster;
      posterElement.alt = `${title} poster`;
    }
  }
  if ($("#heroTitle")) $("#heroTitle").innerHTML = `${escapeHtml(title)}<br><em>on the big screen.</em>`;
  if ($("#heroOverview")) $("#heroOverview").textContent = item.overview || "A story worth your time.";
}

async function loadGenres() {
  const select = $("#genreFilter");
  if (!select) return;
  const requestedType = state.catalogType;
  const requestId = ++genreRequestId;
  try {
    const data = await tmdb(`/genre/${requestedType}/list`, { language: "en-US" });
    if (requestId !== genreRequestId || requestedType !== state.catalogType) return;
    select.innerHTML = `<option value="">All genres</option>${(data.genres || []).map(genre =>
      `<option value="${Number(genre.id)}">${escapeHtml(genre.name)}</option>`
    ).join("")}`;
  } catch (error) {
    if (requestId === genreRequestId && requestedType === state.catalogType) {
      showError($("#catalogGrid"), error, "Could not load genres.");
    }
  }
}

async function loadCatalog({ append = false } = {}) {
  if (append && catalogLoading) return;
  const requestId = ++catalogRequestId;
  catalogLoading = true;
  const grid = $("#catalogGrid");
  const button = $("#loadMore");
  if (!append) {
    state.catalogPage = 1;
    state.catalogResults = [];
    if (grid) grid.innerHTML = `<p class="loading-line">Loading collection…</p>`;
  }
  if (button) button.disabled = true;
  const dateSort = state.catalogType === "tv" ? "first_air_date" : "primary_release_date";
  const sortBy = $("#sortFilter")?.value || "popularity.desc";
  const params = {
    language: "en-US",
    page: append ? state.catalogPage + 1 : 1,
    sort_by: sortBy.replace("primary_release_date", dateSort),
    with_genres: $("#genreFilter")?.value || undefined,
    with_original_language: state.catalogType === "movie"
      ? $("#movieLanguageFilter")?.value || undefined
      : undefined
  };
  try {
    const data = await tmdb(`/discover/${state.catalogType}`, params);
    if (requestId !== catalogRequestId) return;
    state.catalogPage = data.page || params.page;
    state.catalogTotalPages = data.total_pages || 1;
    state.catalogResults = append ? [...state.catalogResults, ...(data.results || [])] : (data.results || []);
    if (grid) grid.innerHTML = renderPosterCards(state.catalogResults) || `<p class="empty-state">No titles match these filters.</p>`;
    const count = $("#resultCount");
    if (count) count.textContent = `${Number(data.total_results || 0).toLocaleString()} TITLES`;
    if (button) button.hidden = state.catalogPage >= state.catalogTotalPages;
  } catch (error) {
    if (requestId === catalogRequestId) showError(grid, error, "Could not load this collection.");
  } finally {
    if (requestId === catalogRequestId) {
      catalogLoading = false;
      if (button) button.disabled = false;
    }
  }
}

async function loadSearch(query) {
  const grid = $("#searchGrid");
  const description = $("#searchDescription");
  state.searchTerm = query.trim();
  if (!state.searchTerm) {
    if (grid) grid.innerHTML = `<p class="empty-state">Enter a title, series, or person to begin.</p>`;
    return;
  }
  if (description) description.textContent = `Results for “${state.searchTerm}”.`;
  if (grid) grid.innerHTML = `<p class="loading-line">Searching the collection…</p>`;
  try {
    const data = await tmdb("/search/multi", { query: state.searchTerm, include_adult: false, language: "en-US" });
    const results = (data.results || []).filter(item => item.media_type !== "person");
    const people = (data.results || []).filter(item => item.media_type === "person");
    if (grid) grid.innerHTML = renderPosterCards(results) + renderPeopleCards(people);
    if (grid && !grid.innerHTML) grid.innerHTML = `<p class="empty-state">No matching films, series, or people found.</p>`;
  } catch (error) {
    showError(grid, error, "Search could not reach TMDB.");
  }
}

async function loadPeople() {
  const grid = $("#peopleGrid");
  if (grid) grid.innerHTML = `<p class="loading-line">Discovering filmmakers…</p>`;
  try {
    const data = await tmdb("/person/popular", { language: "en-US" });
    renderCollection(grid, data.results || [], "people");
  } catch (error) {
    showError(grid, error, "Could not load people.");
  }
}

function openCatalog(page) {
  state.catalogType = page === "tv" ? "tv" : "movie";
  const movieLanguageFilter = $("#movieLanguageFilter");
  if (movieLanguageFilter) movieLanguageFilter.hidden = state.catalogType !== "movie";
  if ($("#catalogTitle")) {
    $("#catalogTitle").innerHTML = `${state.catalogType === "tv" ? "Series" : "Movies"}<span class="accent">.</span>`;
  }
  if ($("#catalogDescription")) {
    $("#catalogDescription").textContent = state.catalogType === "tv"
      ? "Explore the series worth staying in for."
      : "Explore Tamil, Malayalam, Telugu and Kannada cinema, or browse films from every language.";
  }
  return loadGenres().then(() => loadCatalog());
}

async function loadWatchlist() {
  const grid = $("#libraryGrid");
  if (!state.user) {
    if (grid) grid.innerHTML = `<p class="empty-state">Sign in to keep your watchlist synced across devices.</p>`;
    return;
  }
  if (grid) grid.innerHTML = `<p class="loading-line">Loading your saved titles…</p>`;
  try {
    const saved = await getWatchlist(state.user.id);
    if (grid) grid.innerHTML = saved.length ? saved.map(item => renderPosterCards([{
      ...item,
      id: item.tmdb_id,
      media_type: item.media_type,
      release_date: item.release_date
    }])).join("") : `<p class="empty-state">Your watchlist is ready for its first film.</p>`;
  } catch (error) {
    showError(grid, error, "Could not load your watchlist.");
  }
}

async function saveItem(id, type, item) {
  if (!state.user) {
    $("#authDialog")?.showModal();
    return;
  }
  try {
    const saved = await toggleSaved(state.user.id, { ...item, id, media_type: type });
    toast(saved ? "Added to your watchlist." : "Removed from your watchlist.");
    if (state.page === "watchlist") await loadWatchlist();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Could not update your watchlist.");
  }
}

async function handleSession(user) {
  state.user = user || null;
  const name = user?.email ? user.email.split("@")[0] : "Guest viewer";
  const initial = name.charAt(0).toUpperCase() || "G";
  if ($("#profileName")) $("#profileName").textContent = name;
  if ($("#profileStatus")) $("#profileStatus").textContent = user ? "Library synced" : "Sign in to sync your library";
  if ($("#avatarInitial")) $("#avatarInitial").textContent = initial;
  if ($("#topAuth")) $("#topAuth").textContent = initial;
  if ($("#authButton")) {
    $("#authButton").textContent = user ? "↙" : "↗";
    $("#authButton").setAttribute("aria-label", user ? "Sign out" : "Sign in");
  }
  if (state.page === "watchlist") await loadWatchlist();
}

async function initializeAuth() {
  const client = getSupabase();
  if (!client) return;
  const { data, error } = await client.auth.getSession();
  if (error) console.error("Could not restore the Supabase session.", error);
  await handleSession(data?.session?.user || null);
  client.auth.onAuthStateChange((_event, session) => {
    void handleSession(session?.user || null);
  });
}

function setAuthMode(mode) {
  state.authMode = mode;
  const submit = $("#authSubmit");
  const toggle = $("#toggleAuthMode");
  const password = $("#authPassword");
  if (submit) submit.innerHTML = mode === "signup" ? "Create account <span>↗</span>" : "Sign in <span>↗</span>";
  if (toggle) toggle.textContent = mode === "signup" ? "Already have an account? Sign in" : "New here? Create an account";
  if (password) password.autocomplete = mode === "signup" ? "new-password" : "current-password";
}

async function submitAuth(event) {
  event.preventDefault();
  const client = getSupabase();
  const message = $("#authMessage");
  const submit = $("#authSubmit");
  if (!client) {
    if (message) message.textContent = "Supabase is not configured in js/config.js.";
    return;
  }
  if (message) message.textContent = "";
  if (submit) submit.disabled = true;
  try {
    const credentials = { email: $("#authEmail").value.trim(), password: $("#authPassword").value };
    const result = state.authMode === "signup"
      ? await client.auth.signUp(credentials)
      : await client.auth.signInWithPassword(credentials);
    if (result.error) throw result.error;
    if (state.authMode === "signup" && !result.data.session) {
      if (message) message.textContent = "Check your email to confirm your account.";
    } else {
      $("#authDialog")?.close();
      toast(state.authMode === "signup" ? "Account created." : "Signed in.");
    }
  } catch (error) {
    if (message) message.textContent = error instanceof Error ? error.message : "Authentication failed.";
  } finally {
    if (submit) submit.disabled = false;
  }
}

function openAuth() {
  if (state.user) {
    const client = getSupabase();
    if (client) void client.auth.signOut().then(({ error }) => {
      if (error) toast(error.message);
    });
    return;
  }
  $("#authDialog")?.showModal();
}

function bindEvents() {
  document.addEventListener("click", event => {
    const link = event.target.closest("[data-page]");
    if (link) {
      event.preventDefault();
      const page = link.dataset.page;
      navigate(page);
      if (page === "movies" || page === "tv") {
        void openCatalog(page);
      } else if (page === "watchlist") {
        void loadWatchlist();
      } else if (page === "people") {
        void loadPeople();
      }
      return;
    }
    const saveButton = event.target.closest(".save-quick");
    if (saveButton) {
      event.preventDefault();
      event.stopPropagation();
      const card = saveButton.closest("[data-id]");
      if (card) void saveItem(Number(card.dataset.id), card.dataset.type || "movie", {
        id: Number(card.dataset.id),
        title: card.querySelector(".poster-info strong")?.textContent || "",
        poster_path: card.querySelector("img")?.src?.split("/w500").pop() || null,
        media_type: card.dataset.type
      });
      return;
    }
    const person = event.target.closest("[data-person]");
    if (person) {
      void openPerson(Number(person.dataset.person));
      return;
    }
    const card = event.target.closest(".poster-card[data-id]");
    if (card) void openDetails(Number(card.dataset.id), card.dataset.type || "movie");
  });
  document.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches(".poster-card[tabindex]")) {
      event.preventDefault();
      event.target.click();
    }
  });
  $("#searchForm")?.addEventListener("submit", event => {
    event.preventDefault();
    navigate("search");
    void loadSearch($("#searchInput")?.value || "");
  });
  $("#genreFilter")?.addEventListener("change", () => void loadCatalog());
  $("#movieLanguageFilter")?.addEventListener("change", () => void loadCatalog());
  $("#sortFilter")?.addEventListener("change", () => void loadCatalog());
  $("#loadMore")?.addEventListener("click", () => void loadCatalog({ append: true }));
  $("#heroDetails")?.addEventListener("click", () => {
    if (state.featured) void openDetails(state.featured.id, mediaTypeOf(state.featured));
  });
  $("#heroWatchlist")?.addEventListener("click", () => {
    if (state.featured) void saveItem(state.featured.id, mediaTypeOf(state.featured), state.featured);
  });
  $("#authButton")?.addEventListener("click", openAuth);
  $("#topAuth")?.addEventListener("click", openAuth);
  $("#authForm")?.addEventListener("submit", submitAuth);
  $("#toggleAuthMode")?.addEventListener("click", () => setAuthMode(state.authMode === "signup" ? "signin" : "signup"));
  $("#closeDetail")?.addEventListener("click", () => $("#detailDialog")?.close());
  window.addEventListener("popstate", () => {
    const page = location.hash.slice(1);
    navigate(pageIds[page] ? page : "home", { updateHash: false });
  });
}

function observeEditorialElements(root = document) {
  root.querySelectorAll(".detail-information-strip, .detail-section, .person-detail").forEach(element => {
    element.classList.add("reveal");
  });
  const elements = root.querySelectorAll(".reveal:not(.is-visible)");
  if (!("IntersectionObserver" in window)) {
    elements.forEach(element => element.classList.add("is-visible"));
    return;
  }
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1 });
  elements.forEach(element => observer.observe(element));
}

function initializeTheme() {
  const toggle = $("#themeToggle");

  const applyTheme = theme => {
    const isLight = theme === "light";
    const nextTheme = isLight ? "dark" : "light";
    const label = `Switch to ${nextTheme} theme`;
    document.documentElement.dataset.theme = isLight ? "light" : "dark";
    if (toggle) {
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
      toggle.setAttribute("aria-pressed", String(isLight));
      const icon = toggle.querySelector("[aria-hidden='true']");
      if (icon) icon.textContent = isLight ? "☾" : "☼";
    }
    const themeColor = $('meta[name="theme-color"]');
    if (themeColor) themeColor.content = isLight ? "#ffffff" : "#000000";
  };

  applyTheme(document.documentElement.dataset.theme);
  toggle?.addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(nextTheme);
    try {
      localStorage.setItem("frame-theme", nextTheme);
    } catch (error) {
      console.warn("Could not save the theme preference.", error);
    }
  });
}

function normalizeAlbumTitle(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

async function loadSoundtrackAlbums(title) {
  const container = $("#soundtrackAlbums");
  if (!container) return;
  const requestId = ++soundtrackRequestId;
  container.innerHTML = `<p class="loading-line">Searching the iTunes catalog…</p>`;

  const url = new URL("https://itunes.apple.com/search");
  url.search = new URLSearchParams({
    term: title,
    entity: "album",
    media: "music",
    limit: "20"
  });

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`iTunes request failed (${response.status}).`);
    const data = await response.json();
    if (requestId !== soundtrackRequestId || !container.isConnected) return;

    const normalizedTitle = normalizeAlbumTitle(title);
    const albums = (data.results || [])
      .filter(album => album.wrapperType === "collection" && album.collectionName)
      .filter(album => normalizeAlbumTitle(album.collectionName).includes(normalizedTitle))
      .slice(0, 6);

    if (!albums.length) {
      container.innerHTML = `<p class="empty-state">No album matching this film was found in the iTunes catalog.</p>`;
      return;
    }

    renderSoundtrackStack(container, albums);
  } catch (error) {
    if (requestId !== soundtrackRequestId) return;
    showError(container, error, "Could not load matching albums from iTunes.");
  }
}

function renderSoundtrackStack(container, albums) {
  const sources = albums.map(album => {
    const artwork = String(album.artworkUrl100 || "").replace(/100x100bb/i, "300x300bb");
    const year = album.releaseDate ? String(album.releaseDate).slice(0, 4) : "";
    let collectionUrl = "";
    try {
      const parsedUrl = new URL(album.collectionViewUrl);
      if (parsedUrl.protocol === "https:" &&
          ["music.apple.com", "itunes.apple.com"].includes(parsedUrl.hostname)) {
        collectionUrl = parsedUrl.href;
      }
    } catch {
      collectionUrl = "";
    }
    const details = [
      year,
      album.primaryGenreName,
      album.trackCount ? `${Number(album.trackCount)} tracks` : ""
    ].filter(Boolean).map(escapeHtml).join(" · ");
    return {
      artwork,
      publisher: album.artistName || "Apple Music",
      title: album.collectionName,
      href: collectionUrl,
      excerpt: details || "Soundtrack album"
    };
  });

  let activeIndex = 0;
  let isOpen = false;
  const panelId = "soundtrack-stack-content";

  container.innerHTML = `
    <div class="source-stack" role="group" aria-label="Soundtrack albums">
      <div class="source-stack__panel">
        <div class="source-stack__bar">
          <button
            type="button"
            class="source-stack__toggle"
            aria-expanded="false"
            aria-controls="${panelId}"
            aria-label="Show ${sources.length} soundtrack albums"
          >
            <span class="source-stack__closed-stack" aria-hidden="true"></span>
            <span class="source-stack__label"></span>
            <span class="source-stack__collapse" aria-hidden="true">⌄</span>
          </button>
        </div>
        <div class="source-stack__clip" id="${panelId}" aria-hidden="true" inert>
          <div class="source-stack__body">
            <div class="source-stack__sourcebar">
              <div class="source-stack__marks" role="group" aria-label="Choose an album"></div>
              <div class="source-stack__navigation">
                <button type="button" class="source-stack__arrow" aria-label="Previous album">‹</button>
                <button type="button" class="source-stack__arrow" aria-label="Next album">›</button>
              </div>
            </div>
            <div class="source-stack__preview" aria-live="polite"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const root = container.querySelector(".source-stack");
  const toggle = root.querySelector(".source-stack__toggle");
  const clip = root.querySelector(".source-stack__clip");
  const closedStack = root.querySelector(".source-stack__closed-stack");
  const label = root.querySelector(".source-stack__label");
  const marks = root.querySelector(".source-stack__marks");
  const preview = root.querySelector(".source-stack__preview");
  const arrows = root.querySelectorAll(".source-stack__arrow");
  const markLimit = Math.min(3, sources.length);
  let outsidePointerHandler = null;

  function renderSelection() {
    const source = sources[activeIndex];
    const first = Math.max(0, Math.min(activeIndex - 1, sources.length - markLimit));
    const visibleSources = sources.slice(first, first + markLimit);
    const albumIcon = (item, index, className = "") => `
      <span class="source-stack__icon ${className}" style="--source-color:${["#a83e3e", "#536b80", "#756547"][index % 3]}">
        ${item.artwork
          ? `<img loading="lazy" src="${escapeHtml(item.artwork)}" alt="">`
          : escapeHtml(item.publisher.slice(0, 1).toUpperCase())}
      </span>
    `;

    root.classList.toggle("is-open", isOpen);
    toggle.setAttribute("aria-expanded", String(isOpen));
    toggle.setAttribute("aria-label", isOpen
      ? "Collapse soundtrack albums"
      : `Show ${sources.length} soundtrack albums`);
    clip.setAttribute("aria-hidden", String(!isOpen));
    clip.inert = !isOpen;
    label.textContent = `${sources.length} soundtrack ${sources.length === 1 ? "album" : "albums"}`;
    closedStack.innerHTML = sources
      .slice(0, markLimit)
      .map((item, index) => albumIcon(item, index))
      .join("");

    marks.innerHTML = visibleSources.map((item, offset) => {
      const index = first + offset;
      return `
        <button
          type="button"
          class="source-stack__mark${index === activeIndex ? " is-active" : ""}"
          data-album-index="${index}"
          aria-label="Show ${escapeHtml(item.title)}"
          aria-pressed="${index === activeIndex}"
        >
          ${albumIcon(item, index)}
        </button>
      `;
    }).join("");

    arrows.forEach(button => {
      button.disabled = sources.length < 2;
    });

    const content = `
      <span class="source-stack__meta">
        <span>${escapeHtml(source.publisher)}</span>
        <span>${activeIndex + 1} / ${sources.length}</span>
      </span>
      <span class="source-stack__headline">
        ${escapeHtml(source.title)}
        ${source.href ? `<span class="source-stack__external" aria-hidden="true">↗</span>` : ""}
      </span>
      <span class="source-stack__excerpt">${source.excerpt}</span>
    `;
    preview.innerHTML = source.href
      ? `<a class="source-stack__card" href="${escapeHtml(source.href)}" target="_blank" rel="noopener noreferrer">${content}</a>`
      : `<div class="source-stack__card">${content}</div>`;
  }

  function setOpen(nextOpen) {
    isOpen = nextOpen;
    renderSelection();
    if (outsidePointerHandler) {
      document.removeEventListener("pointerdown", outsidePointerHandler);
      outsidePointerHandler = null;
    }
    if (isOpen) {
      outsidePointerHandler = event => {
        if (!root.contains(event.target)) setOpen(false);
      };
      document.addEventListener("pointerdown", outsidePointerHandler);
    }
  }

  function select(index, focusSelection = false) {
    activeIndex = (sources.length + index) % sources.length;
    renderSelection();
    if (focusSelection) {
      root.querySelector(`[data-album-index="${activeIndex}"]`)?.focus();
    }
  }

  toggle.addEventListener("click", () => setOpen(!isOpen));
  marks.addEventListener("click", event => {
    const mark = event.target.closest("[data-album-index]");
    if (mark) select(Number(mark.dataset.albumIndex));
  });
  arrows[0].addEventListener("click", () => select(activeIndex - 1));
  arrows[1].addEventListener("click", () => select(activeIndex + 1));
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      setOpen(false);
      toggle.focus();
      return;
    }
    if (!isOpen || !["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? sources.length - 1
        : activeIndex + (event.key === "ArrowRight" ? 1 : -1);
    select(nextIndex, event.target.hasAttribute("data-album-index"));
  });

  renderSelection();
}

function initializeApp() {
  initializeTheme();
  bindEvents();
  $$(".content-section, .page-intro, .footer").forEach(element => element.classList.add("reveal"));
  const initialPage = pageIds[location.hash.slice(1)] ? location.hash.slice(1) : "home";
  navigate(initialPage, { updateHash: false });
  if (!tmdbConfigured()) {
    const error = new Error("Add your TMDB API Read Access Token in js/config.js.");
    if (initialPage === "home") {
      ["#trendingRow", "#popularMovies", "#popularTv"].forEach(selector => showError($(selector), error, "TMDB is not configured."));
    } else if (initialPage === "movies" || initialPage === "tv") {
      showError($("#catalogGrid"), error, "TMDB is not configured.");
    } else if (initialPage === "people") {
      showError($("#peopleGrid"), error, "TMDB is not configured.");
    }
  } else if (initialPage === "home") {
    void loadHome();
  } else if (initialPage === "movies" || initialPage === "tv") {
    void openCatalog(initialPage);
  } else if (initialPage === "people") {
    void loadPeople();
  } else if (initialPage === "search") {
    void loadSearch($("#searchInput")?.value || "");
  }
  void initializeAuth();
}

document.addEventListener("DOMContentLoaded", initializeApp, { once: true });

/* ==========================================
   FRAME — COMPLETE MOVIE / SERIES DETAILS
========================================== */

async function openDetails(id, type = "movie") {
  try {
    const data = await tmdb(`/${type}/${id}`, {
      language: "en-US",
      append_to_response:
        "credits,videos,similar,recommendations,images,release_dates,content_ratings"
    });

    state.selected = {
      ...data,
      media_type: type
    };

    renderDetailPage(data, type);

    navigate("detail");

    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });

  } catch (error) {
    console.error(error);
    toast("Unable to load title details.");
  }
}


/* ==========================================
   DETAIL PAGE RENDERER
========================================== */

function renderDetailPage(data, type) {
  const isMovie = type === "movie";

  const title = titleOf(data);

  const backdrop = imageUrl(data.backdrop_path || data.poster_path, "original");

  const releaseDate = isMovie
    ? data.release_date
    : data.first_air_date;

  const year = releaseDate
    ? releaseDate.slice(0, 4)
    : "TBA";

  const runtime = isMovie
    ? formatRuntime(data.runtime)
    : `${data.number_of_seasons || 0} Seasons · ${data.number_of_episodes || 0} Episodes`;

  const rating = Number(data.vote_average || 0).toFixed(1);

  const genres = (data.genres || [])
    .map(genre => `
      <span class="detail-genre">
        ${escapeHtml(genre.name)}
      </span>
    `)
    .join("");

  const cast = data.credits?.cast || [];
  const crew = data.credits?.crew || [];

  const directors = crew.filter(person =>
    person.job === "Director"
  );

  const writers = crew.filter(person =>
    ["Writer", "Screenplay", "Story", "Teleplay", "Creator"]
      .includes(person.job)
  );

  const producers = crew.filter(person =>
    person.job === "Producer" ||
    person.job === "Executive Producer"
  );
  const crewPeople = [
    ...new Map(
      [...directors, ...writers, ...producers].map(person => [person.id, person])
    ).values()
  ].slice(0, 20);

  const trailer = findTrailer(data.videos?.results || []);

  const companies = data.production_companies || [];

  const recommendations =
    data.recommendations?.results?.length
      ? data.recommendations.results
      : data.similar?.results || [];

  const contentRating = getContentRating(data, type);


  $("#detailContent").innerHTML = `

    <!-- DETAIL HERO -->

    <section class="movie-detail-hero">

      <div class="movie-detail-artwork${isMovie && trailer ? " movie-detail-artwork--video" : ""}">
        ${
          isMovie && trailer
            ? `<iframe class="movie-detail-backdrop movie-detail-backdrop-video" src="${trailerEmbedUrl(trailer)}" title="${escapeHtml(title)} trailer" allow="autoplay; encrypted-media; picture-in-picture" aria-hidden="true" tabindex="-1"></iframe>`
            : backdrop
              ? `<img class="movie-detail-backdrop" src="${escapeHtml(backdrop)}" alt="" aria-hidden="true">`
              : `<div class="movie-detail-backdrop movie-detail-backdrop--empty" aria-hidden="true"></div>`
        }
      </div>

      <div class="movie-detail-inner">

        <div class="movie-detail-information">

          <div class="eyebrow muted">
            TITLE INFORMATION
            <span> / ${isMovie ? "FILM" : "SERIES"}</span>
          </div>

          <h1 class="movie-detail-title">
            ${escapeHtml(title)}
          </h1>

          ${
            data.tagline
              ? `
                <p class="movie-detail-tagline">
                  "${escapeHtml(data.tagline)}"
                </p>
              `
              : ""
          }

          <div class="movie-detail-meta">

            <span>${year}</span>

            ${contentRating
              ? `<span>${escapeHtml(contentRating)}</span>`
              : ""
            }

            ${runtime
              ? `<span>${escapeHtml(runtime)}</span>`
              : ""
            }

            <span>★ ${rating} / 10</span>

            <span>
              ${Number(data.vote_count || 0).toLocaleString()} votes
            </span>

          </div>


          <div class="movie-detail-genres">
            ${genres}
          </div>


          <div class="movie-detail-actions">

            <button
              class="primary-btn"
              id="detailWatchlistButton"
            >
              ＋ Add to watchlist
            </button>

            ${
              trailer && !isMovie
                ? `
                  <button
                    class="ghost-btn"
                    id="detailTrailerButton"
                  >
                    ▶ Watch trailer
                  </button>
                `
                : ""
            }

          </div>


          <div class="movie-detail-overview">

            <div class="eyebrow muted">
              THE STORY
            </div>

            <p>
              ${escapeHtml(data.overview || "Synopsis not available.")}
            </p>

          </div>

        </div>

      </div>

      <div class="detail-bottom-label">
        FRAME / ${String(data.id).padStart(6, "0")}
      </div>

    </section>


    <!-- DETAIL CONTENT -->

    <div class="detail-main-content">


      <!-- QUICK INFORMATION -->

      <section class="detail-information-strip">

        <div>
          <small>RELEASE DATE</small>
          <strong>${releaseDate || "TBA"}</strong>
        </div>

        <div>
          <small>ORIGINAL LANGUAGE</small>
          <strong>${escapeHtml((data.original_language || "N/A").toUpperCase())}</strong>
        </div>

        <div>
          <small>STATUS</small>
          <strong>${escapeHtml(data.status || "N/A")}</strong>
        </div>

        <div>
          <small>POPULARITY</small>
          <strong>${Number(data.popularity || 0).toFixed(0)}</strong>
        </div>

      </section>


      <!-- CAST -->

      <section class="detail-section">

        <div class="detail-section-heading">

          <div>
            <div class="eyebrow muted">
              THE PEOPLE BEHIND THE STORY
            </div>

            <h2>
              Cast<span class="accent">.</span>
            </h2>
          </div>

          <span class="detail-section-count">
            ${cast.length} CAST MEMBERS
          </span>

        </div>


        <div class="detail-people-carousel" id="detailCastCarousel"></div>

      </section>


      <!-- CREW -->

      <section class="detail-section">

        <div class="detail-section-heading">

          <div>
            <div class="eyebrow muted">
              BEHIND THE CAMERA
            </div>

            <h2>
              The crew<span class="accent">.</span>
            </h2>
          </div>

        </div>


        <div class="detail-people-carousel" id="detailCrewCarousel"></div>

      </section>


      <!-- TRAILER -->

      ${
        trailer && !isMovie
          ? `
            <section class="detail-section">

              <div class="detail-section-heading">

                <div>
                  <div class="eyebrow muted">
                    WATCH THE PREVIEW
                  </div>

                  <h2>
                    Official trailer<span class="accent">.</span>
                  </h2>
                </div>

              </div>


              <div class="trailer-container">

                <iframe
                  src="https://www.youtube-nocookie.com/embed/${trailer.key}"
                  title="${escapeHtml(title)} official trailer"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowfullscreen
                  loading="lazy"
                ></iframe>

              </div>

            </section>
          `
          : ""
      }

      ${
        isMovie
          ? `
            <section class="detail-section soundtrack-section">
              <div class="detail-section-heading">
                <div>
                  <div class="eyebrow muted">MUSIC FROM THE FILM</div>
                  <h2>Soundtrack albums<span class="accent">.</span></h2>
                </div>
              </div>
              <div class="soundtrack-grid" id="soundtrackAlbums" aria-live="polite">
                <p class="loading-line">Searching the iTunes catalog…</p>
              </div>
            </section>
          `
          : ""
      }

      <!-- PRODUCTION -->

      <section class="detail-section">

        <div class="detail-section-heading">

          <div>
            <div class="eyebrow muted">
              THE MAKING OF IT
            </div>

            <h2>
              Production<span class="accent">.</span>
            </h2>
          </div>

        </div>


        <div class="production-grid">

          <div class="production-item">

            <small>ORIGINAL TITLE</small>

            <strong>
              ${escapeHtml(data.original_title || data.original_name || title)}
            </strong>

          </div>


          <div class="production-item">

            <small>BUDGET</small>

            <strong>
              ${isMovie ? formatMoney(data.budget) : "Not available"}
            </strong>

          </div>


          <div class="production-item">

            <small>REVENUE</small>

            <strong>
              ${isMovie ? formatMoney(data.revenue) : "Not available"}
            </strong>

          </div>


          <div class="production-item">

            <small>PRODUCTION STATUS</small>

            <strong>
              ${escapeHtml(data.status || "N/A")}
            </strong>

          </div>

        </div>


        ${
          companies.length
            ? `
              <div class="production-companies">

                <div class="eyebrow muted">
                  PRODUCTION COMPANIES
                </div>

                <div class="company-list">

                  ${companies.map(company => `
                    <div class="company-item">

                      ${
                        company.logo_path
                          ? `
                            <img
                              src="${imageUrl(company.logo_path, "w185")}"
                              alt="${escapeHtml(company.name)}"
                            >
                          `
                          : ""
                      }

                      <span>
                        ${escapeHtml(company.name)}
                      </span>

                    </div>
                  `).join("")}

                </div>

              </div>
            `
            : ""
        }

      </section>


      <!-- RECOMMENDATIONS -->

      ${
        recommendations.length
          ? `
            <section class="detail-section">

              <div class="detail-section-heading">

                <div>
                  <div class="eyebrow muted">
                    KEEP EXPLORING
                  </div>

                  <h2>
                    You might also like<span class="accent">.</span>
                  </h2>
                </div>

              </div>


              <div class="poster-row">

                ${recommendations
                  .filter(item => item.poster_path)
                  .slice(0, 12)
                  .map(item => `
                    <article
                      class="poster-card"
                      data-id="${item.id}"
                      data-type="${type}"
                    >

                      <div class="poster-wrap">

                        <img
                          loading="lazy"
                          src="${imageUrl(item.poster_path, "w500")}"
                          alt="${escapeHtml(titleOf(item))}"
                        >

                        <span class="poster-rating">
                          ★ ${Number(item.vote_average || 0).toFixed(1)}
                        </span>

                      </div>

                      <div class="poster-info">

                        <strong>
                          ${escapeHtml(titleOf(item))}
                        </strong>

                        <small>
                          ${yearText(item)}
                        </small>

                      </div>

                    </article>
                  `).join("")}

              </div>

            </section>
          `
          : ""
      }

    </div>

  `;

  mountDetailPeopleCarousel(
    $("#detailCastCarousel"),
    cast.slice(0, 20),
    person => person.character || "Unknown role",
    "Cast members"
  );
  mountDetailPeopleCarousel(
    $("#detailCrewCarousel"),
    crewPeople,
    person => person.job || "Crew",
    "Crew members"
  );
  if (isMovie) void loadSoundtrackAlbums(title);

  /* WATCHLIST BUTTON */

  $("#detailWatchlistButton").onclick = () => {

    saveItem(
      data.id,
      type,
      data
    );

  };


  /* TRAILER BUTTON */

  const trailerButton = $("#detailTrailerButton");

  if (trailerButton && trailer) {

    trailerButton.onclick = () => {

      const section = document.querySelector(
        ".trailer-container"
      );

      section?.scrollIntoView({
        behavior: "smooth",
        block: "center"
      });

    };

  }


  /* ANIMATIONS */

  observeEditorialElements($("#detailContent"));

}


/* ==========================================
   RUNTIME FORMAT
========================================== */

function formatRuntime(minutes) {

  if (!minutes) return "";

  const hours = Math.floor(minutes / 60);

  const mins = minutes % 60;

  if (!hours) return `${mins} min`;

  return `${hours}h ${mins}m`;

}


/* ==========================================
   MONEY FORMAT
========================================== */

function formatMoney(amount) {

  if (!amount) return "Not available";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0
  }).format(amount);

}


/* ==========================================
   TRAILER FINDER
========================================== */

function trailerEmbedUrl(trailer) {
  const key = encodeURIComponent(trailer.key);
  return `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&mute=1&controls=0&loop=1&playlist=${key}&playsinline=1&rel=0&modestbranding=1&cc_load_policy=0`;
}

function findTrailer(videos) {

  return (
    videos.find(video =>
      video.site === "YouTube" &&
      video.type === "Trailer" &&
      video.official
    ) ||

    videos.find(video =>
      video.site === "YouTube" &&
      video.type === "Trailer"
    ) ||

    videos.find(video =>
      video.site === "YouTube" &&
      video.type === "Teaser"
    )
  );

}


/* ==========================================
   CONTENT RATING
========================================== */

function getContentRating(data, type) {

  if (type === "movie") {

    const results =
      data.release_dates?.results || [];

    const us = results.find(
      country => country.iso_3166_1 === "US"
    );

    return us?.release_dates?.find(
      item => item.certification
    )?.certification || "";

  }


  const results =
    data.content_ratings?.results || [];

  const us = results.find(
    country => country.iso_3166_1 === "US"
  );

  return us?.rating || "";

}


function renderDetailPeopleCards(people, subtitleFor) {
  return people.filter(person => person?.id).map(person => `
    <article
      class="poster-card detail-person-card"
      data-person="${Number(person.id)}"
      tabindex="0"
    >
      <div class="poster-wrap">
        <img
          loading="lazy"
          src="${escapeHtml(imageUrl(person.profile_path, "w185") || "https://placehold.co/300x400/171a20/777?text=No+Image")}"
          alt="${escapeHtml(person.name)}"
        >
      </div>
      <div class="poster-info">
        <strong>${escapeHtml(person.name)}</strong>
        <small>${escapeHtml(subtitleFor(person))}</small>
      </div>
    </article>
  `).join("");
}

function mountDetailPeopleCarousel(container, people, subtitleFor, label) {
  if (!container) return;
  const cardsMarkup = renderDetailPeopleCards(people, subtitleFor);
  if (!cardsMarkup) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(label)} information is unavailable.</p>`;
    return;
  }
  mountFlexCarousel(container, cardsMarkup, {
    label,
    className: "flex-carousel--portraits",
    selectOnAnyCard: true,
    onSelect: card => void openPerson(Number(card.dataset.person))
  });
}


/* ==========================================
   PERSON DETAIL
========================================== */

async function openPerson(id) {

  try {

    const person = await tmdb(
      `/person/${id}`,
      {
        language: "en-US",
        append_to_response: "combined_credits,images"
      }
    );

    const portraitImage =
      imageUrl(person.profile_path, "h632") ||
      "https://placehold.co/400x600/171a20/777?text=No+Image";
    const alternatePortrait = person.images?.profiles?.find(profile =>
      profile.file_path && profile.file_path !== person.profile_path
    );
    const backImage = alternatePortrait
      ? imageUrl(alternatePortrait.file_path, "h632")
      : "";

    const credits =
      person.combined_credits?.cast || [];


    const knownFor = credits
      .filter(item => item.poster_path)
      .sort((a, b) =>
        (b.popularity || 0) -
        (a.popularity || 0)
      )
      .slice(0, 12);


    $("#detailContent").innerHTML = `

      <section class="person-detail">

        <div class="person-profile">

          <div class="person-lanyard-hang">
            <span class="person-lanyard-strap" aria-hidden="true"></span>
            <span class="person-lanyard-ring" aria-hidden="true"></span>
            <span class="person-lanyard-clip" aria-hidden="true"></span>

            <button
              class="person-lanyard-card"
              id="personPortraitCard"
              type="button"
              aria-label="Flip ${escapeHtml(person.name)}'s portrait card"
              aria-pressed="false"
            >
              <span class="person-lanyard-face person-lanyard-face--front">
                <img
                  src="${escapeHtml(portraitImage)}"
                  alt=""
                >
              </span>
              <span class="person-lanyard-face person-lanyard-face--back">
                ${
                  backImage
                    ? `<img src="${escapeHtml(backImage)}" alt="">`
                    : `
                      <span class="person-lanyard-back-copy">
                        <span class="person-lanyard-brand">FRAME</span>
                        <strong>${escapeHtml(person.name)}</strong>
                        <small>${escapeHtml(person.known_for_department || "Artist")}</small>
                      </span>
                    `
                }
              </span>
            </button>
          </div>

        </div>


        <div class="person-information">

          <div class="eyebrow muted">
            THE PEOPLE OF CINEMA
          </div>

          <h1>
            ${escapeHtml(person.name)}
            <span class="accent">.</span>
          </h1>

          <div class="person-meta">

            <span>
              ${escapeHtml(person.known_for_department || "Artist")}
            </span>

            ${
              person.birthday
                ? `<span>Born ${person.birthday}</span>`
                : ""
            }

            ${
              person.place_of_birth
                ? `<span>${escapeHtml(person.place_of_birth)}</span>`
                : ""
            }

          </div>

          <h3>Biography</h3>

          <p>
            ${escapeHtml(
              person.biography ||
              "Biography information is not available."
            )}
          </p>

        </div>

      </section>


      <section class="detail-section">

        <div class="detail-section-heading">

          <div>
            <div class="eyebrow muted">
              SELECTED FILMOGRAPHY
            </div>

            <h2>
              Known for<span class="accent">.</span>
            </h2>
          </div>

        </div>


        <div class="poster-grid">

          ${knownFor.map(item => {

            const mediaType = item.media_type || "movie";

            return `
              <article
                class="poster-card"
                data-id="${item.id}"
                data-type="${mediaType}"
              >

                <div class="poster-wrap">

                  <img
                    loading="lazy"
                    src="${imageUrl(item.poster_path, "w500")}"
                    alt="${escapeHtml(titleOf(item))}"
                  >

                </div>

                <div class="poster-info">

                  <strong>
                    ${escapeHtml(titleOf(item))}
                  </strong>

                  <small>
                    ${yearText(item)}
                  </small>

                </div>

              </article>
            `;

          }).join("")}

        </div>

      </section>

    `;

    const portraitCard = $("#personPortraitCard");
    portraitCard?.addEventListener("click", () => {
      const isFlipped = portraitCard.classList.toggle("is-flipped");
      portraitCard.setAttribute("aria-pressed", String(isFlipped));
    });

    navigate("detail");
    observeEditorialElements($("#detailContent"));

    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });


  } catch (error) {

    toast("Unable to load person details.");

  }

}