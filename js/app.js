import { CONFIG } from "./config.js";

import {
  tmdb,
  imageUrl,
  titleOf,
  yearOf,
  mediaTypeOf,
  tmdbConfigured
} from "./services/tmdb.js";

import { getSupabase } from "./services/supabase.js";

import {
  getWatchlist,
  toggleSaved
} from "./services/library.js";


const $ = (selector, root = document) =>
  root.querySelector(selector);


const state = {
  page: "home",
  catalogType: "movie",
  catalogPage: 1,
  catalogTotal: 1,
  genre: "",
  sort: "popularity.desc",
  search: "",
  currentUser: null,
  authMode: "signin",
  selected: null
};


const toast = message => {
  const el = $("#toast");

  el.textContent = message;
  el.classList.add("show");

  setTimeout(() => {
    el.classList.remove("show");
  }, 2600);
};


const yearText = item =>
  yearOf(item) || "Release date TBA";


const ratingText = item =>
  Number(item.vote_average || 0).toFixed(1);


const poster = item =>
  imageUrl(item.poster_path, "w500") ||
  "https://placehold.co/500x750/171a20/777?text=No+Poster";


function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}


/* POSTER CARD */

function card(item) {
  const type = mediaTypeOf(item);

  return `
    <article
      class="poster-card"
      data-id="${item.id}"
      data-type="${type}"
    >

      <div class="poster-wrap">

        <img
          loading="lazy"
          src="${poster(item)}"
          alt="${escapeHtml(titleOf(item))} poster"
        >

        <span class="poster-rating">
          ★ ${ratingText(item)}
        </span>

        <button
          class="save-quick"
          data-save="${item.id}"
          data-type="${type}"
          aria-label="Save ${escapeHtml(titleOf(item))}"
        >
          ＋
        </button>

      </div>

      <div class="poster-info">

        <strong>${escapeHtml(titleOf(item))}</strong>

        <small>
          ${yearText(item)} ·
          ${type === "tv" ? "SERIES" : "FILM"}
        </small>

      </div>

    </article>
  `;
}


/* RENDER CARDS */

function renderCards(target, items) {
  $(target).innerHTML = items?.length
    ? items.map(card).join("")
    : `<div class="empty-state">Nothing to show here yet.</div>`;
}


/* NAVIGATION */

function showPage(page) {
  state.page = page;

  document.querySelectorAll(".page").forEach(el => {
    el.classList.remove("active");
  });

  const id = ({
    home: "homePage",
    movies: "catalogPage",
    tv: "catalogPage",
    people: "catalogPage",
    watchlist: "libraryPage",
    ratings: "libraryPage",
    search: "searchPage",
    detail: "detailPage"
  })[page] || "homePage";

  $(`#${id}`).classList.add("active");

  document.querySelectorAll("[data-page]").forEach(a => {
    a.classList.toggle("active", a.dataset.page === page);
  });

  $("#currentSection").textContent = page.toUpperCase();

  if (page === "movies" || page === "tv") {
    loadCatalog(true);
  }

  if (page === "watchlist") {
    loadLibrary();
  }

  if (page === "ratings") {
    $("#libraryTitle").innerHTML =
      'Your ratings<span class="accent">.</span>';

    $("#libraryDescription").textContent =
      "Your personal ratings.";

    loadLibrary();
  }

  if (page === "home") {
    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });
  }
}


function navigate(page) {
  history.pushState(
    { page },
    "",
    `#${page}`
  );

  showPage(page);
}


/* GLOBAL CLICK HANDLER */

document.addEventListener("click", event => {

  const nav = event.target.closest("[data-page]");

  if (nav) {
    event.preventDefault();
    navigate(nav.dataset.page);
  }

  const posterCard = event.target.closest(".poster-card");

  if (
    posterCard &&
    !event.target.closest("[data-save]")
  ) {
    openDetails(
      Number(posterCard.dataset.id),
      posterCard.dataset.type
    );
  }

  const save = event.target.closest("[data-save]");

  if (save) {
    event.stopPropagation();

    saveItem(
      Number(save.dataset.save),
      save.dataset.type
    );
  }

});


window.addEventListener("popstate", () => {
  showPage(location.hash.slice(1) || "home");
});


/* HOME PAGE */

async function loadHome() {

  if (!tmdbConfigured()) {

    $("#heroTitle").innerHTML =
      'Your next<br><em>favourite film.</em>';

    $("#heroOverview").textContent =
      "Add your TMDB API Read Access Token in js/config.js to load live film and series data.";

    [
      "#trendingRow",
      "#popularMovies",
      "#popularTv"
    ].forEach(id => {
      $(id).innerHTML =
        `<div class="empty-state">Connect TMDB to load titles.</div>`;
    });

    return;
  }

  try {

    const [
      trending,
      movies,
      tv
    ] = await Promise.all([

      tmdb("/trending/all/week", {
        language: "en-US"
      }),

      tmdb("/movie/popular", {
        language: "en-US",
        page: 1
      }),

      tmdb("/tv/popular", {
        language: "en-US",
        page: 1
      })

    ]);

    renderCards(
      "#trendingRow",
      trending.results.slice(0, 12)
    );

    renderCards(
      "#popularMovies",
      movies.results.slice(0, 12)
    );

    renderCards(
      "#popularTv",
      tv.results.slice(0, 12)
    );


    const featured =
      trending.results.find(
        x => x.backdrop_path && x.overview
      ) || movies.results[0];


    if (featured) {

      $("#heroBackdrop").style.backgroundImage =
        `url("${imageUrl(
          featured.backdrop_path || featured.poster_path,
          "original"
        )}")`;


      const words = escapeHtml(titleOf(featured)).split(" ");

      $("#heroTitle").innerHTML = `
        ${words.slice(0, 2).join(" ")}<br>
        <em>${words.slice(2).join(" ") || "worth discovering."}</em>
      `;


      $("#heroOverview").textContent =
        featured.overview || "";


      $("#heroMeta").textContent =
        `${yearText(featured)} · ★ ${ratingText(featured)} · ${mediaTypeOf(featured).toUpperCase()}`;


      $("#heroDetails").onclick = () => {
        openDetails(
          featured.id,
          mediaTypeOf(featured)
        );
      };


      $("#heroWatchlist").onclick = () => {
        saveItem(
          featured.id,
          mediaTypeOf(featured),
          featured
        );
      };

    }

  } catch (error) {
    showError(error);
  }

}


/* MOVIE / TV CATALOG */

async function loadCatalog(reset = false) {

  if (reset) {
    state.catalogPage = 1;
    $("#catalogGrid").innerHTML = "";
  }

  state.catalogType =
    state.page === "tv" ? "tv" : "movie";

  const isTv = state.catalogType === "tv";

  $("#catalogEyebrow").textContent =
    isTv ? "EPISODIC STORIES" : "THE COLLECTION";

  $("#catalogTitle").innerHTML =
    `${isTv ? "TV Series" : "Movies"}<span class="accent">.</span>`;

  $("#catalogDescription").textContent =
    isTv
      ? "Explore series from every genre and era."
      : "Explore films from every genre and era.";


  try {

    const data = await tmdb(
      `/discover/${state.catalogType}`,
      {
        include_adult: false,
        include_video: false,
        language: "en-US",
        page: state.catalogPage,
        sort_by: state.sort,
        with_genres: state.genre
      }
    );


    state.catalogTotal = data.total_pages;

    $("#resultCount").textContent =
      `${data.total_results.toLocaleString()} TITLES`;


    $("#catalogGrid").insertAdjacentHTML(
      "beforeend",
      data.results.map(card).join("")
    );


    $("#loadMore").hidden =
      state.catalogPage >= Math.min(data.total_pages, 500);


  } catch (error) {

    $("#catalogGrid").innerHTML =
      `<div class="empty-state">${escapeHtml(error.message)}</div>`;

  }

}


/* GENRES */

async function loadGenres(type = "movie") {

  try {

    const data = await tmdb(
      `/genre/${type}/list`,
      {
        language: "en"
      }
    );

    $("#genreFilter").innerHTML =
      `<option value="">All genres</option>` +
      data.genres.map(g => `
        <option value="${g.id}">
          ${escapeHtml(g.name)}
        </option>
      `).join("");

  } catch {}

}


/* SEARCH */

async function runSearch(query) {

  state.search = query;

  showPage("search");

  $("#searchDescription").textContent =
    `Results for “${query}”`;

  $("#searchGrid").innerHTML =
    `<div class="loading-line">Searching…</div>`;


  if (!query.trim()) {
    $("#searchGrid").innerHTML = "";
    return;
  }


  try {

    const data = await tmdb(
      "/search/multi",
      {
        query,
        include_adult: false,
        language: "en-US",
        page: 1
      }
    );


    renderCards(
      "#searchGrid",
      data.results.filter(x =>
        ["movie", "tv"].includes(x.media_type)
      )
    );


  } catch (error) {

    $("#searchGrid").innerHTML =
      `<div class="empty-state">${escapeHtml(error.message)}</div>`;

  }

}


/* MOVIE / SERIES DETAILS */

async function openDetails(id, type) {

  try {

    const data = await tmdb(
      `/${type}/${id}`,
      {
        language: "en-US",
        append_to_response:
          "credits,videos,similar,recommendations"
      }
    );


    state.selected = {
      ...data,
      media_type: type
    };


    const backdrop = imageUrl(
      data.backdrop_path || data.poster_path,
      "original"
    );


    $("#detailModalContent").innerHTML = `

      <div
        class="detail-hero"
        style="
          background-image:
          linear-gradient(90deg,#101319dd,#10131955),
          url('${backdrop}')
        "
      >

        <div class="detail-hero-content">

          <div class="eyebrow muted">
            ${type.toUpperCase()} · ${yearText(data)}
          </div>

          <h2>${escapeHtml(titleOf(data))}</h2>

          <div class="detail-meta">

            <span>★ ${ratingText(data)} / 10</span>

            <span>
              ${escapeHtml(
                (data.genres || [])
                  .map(g => g.name)
                  .join(" · ")
              )}
            </span>

            <span>
              ${
                data.runtime
                  ? `${data.runtime} MIN`
                  : (
                    data.number_of_seasons
                      ? `${data.number_of_seasons} SEASONS`
                      : ""
                  )
              }
            </span>

          </div>

          <button
            class="primary-btn detail-save"
            data-save="${data.id}"
            data-type="${type}"
          >
            ＋ Add to watchlist
          </button>

        </div>

      </div>

      <div class="detail-body">

        <div class="eyebrow muted">SYNOPSIS</div>

        <p>
          ${escapeHtml(data.overview || "No synopsis available.")}
        </p>

        <div class="eyebrow muted">TOP CAST</div>

        <p>
          ${escapeHtml(
            (data.credits?.cast || [])
              .slice(0, 8)
              .map(x => x.name)
              .join(" · ") ||
            "Cast information unavailable."
          )}
        </p>

      </div>

    `;


    $("#detailDialog").showModal();

  } catch (error) {

    toast(error.message);

  }

}


/* WATCHLIST */

async function saveItem(id, type, supplied = null) {

  if (!state.currentUser) {
    $("#authDialog").showModal();
    toast("Sign in to save titles.");
    return;
  }


  try {

    const item =
      supplied ||
      state.selected ||
      await tmdb(`/${type}/${id}`);


    const saved = await toggleSaved(
      state.currentUser.id,
      {
        ...item,
        id,
        media_type: type
      }
    );


    toast(
      saved
        ? "Added to your watchlist"
        : "Removed from your watchlist"
    );


    if (state.page === "watchlist") {
      loadLibrary();
    }


  } catch (error) {

    toast(error.message);

  }

}


/* LOAD WATCHLIST */

async function loadLibrary() {

  $("#libraryTitle").innerHTML =
    `${state.page === "ratings" ? "Your ratings" : "Watchlist"}<span class="accent">.</span>`;


  if (!state.currentUser) {

    $("#libraryGrid").innerHTML =
      `<div class="empty-state">Sign in to keep your watchlist synced across devices.</div>`;

    return;
  }


  try {

    const rows = await getWatchlist(
      state.currentUser.id
    );


    $("#libraryGrid").innerHTML = rows.length

      ? rows.map(row => `

        <article
          class="poster-card"
          data-id="${row.tmdb_id}"
          data-type="${row.media_type}"
        >

          <div class="poster-wrap">

            <img
              loading="lazy"
              src="${
                row.poster_path
                  ? imageUrl(row.poster_path, "w500")
                  : "https://placehold.co/500x750/171a20/777?text=No+Poster"
              }"
              alt=""
            >

            <span class="poster-rating">
              ★ ${Number(row.vote_average || 0).toFixed(1)}
            </span>

            <button
              class="save-quick"
              data-save="${row.tmdb_id}"
              data-type="${row.media_type}"
            >
              −
            </button>

          </div>

          <div class="poster-info">

            <strong>${escapeHtml(row.title)}</strong>

            <small>
              ${(row.release_date || "").slice(0, 4)}
              · ${row.media_type.toUpperCase()}
            </small>

          </div>

        </article>

      `).join("")

      : `
        <div class="empty-state">
          Your watchlist is empty. Save a film or series to see it here.
        </div>
      `;


  } catch (error) {

    $("#libraryGrid").innerHTML =
      `<div class="empty-state">${escapeHtml(error.message)}</div>`;

  }

}


/* ERROR HANDLING */

function showError(error) {
  console.error(error);
  toast(error.message || "Something went wrong.");
}


/* AUTHENTICATION */

async function setupAuth() {

  const sb = getSupabase();

  if (!sb) {

    $("#profileStatus").textContent =
      "Supabase not configured";

    $("#authButton").title =
      "Configure Supabase in js/config.js";

    return;
  }


  const { data } = await sb.auth.getSession();

  state.currentUser =
    data.session?.user || null;


  updateProfile();


  sb.auth.onAuthStateChange((_event, session) => {

    state.currentUser =
      session?.user || null;

    updateProfile();

    if (state.page === "watchlist") {
      loadLibrary();
    }

  });

}


/* UPDATE PROFILE */

function updateProfile() {

  const user = state.currentUser;

  const label =
    user?.email || "Guest viewer";


  $("#profileName").textContent =
    user ? label.split("@")[0] : "Guest viewer";


  $("#profileStatus").textContent =
    user
      ? "Your library is synced"
      : "Sign in to sync your library";


  $("#avatarInitial").textContent =
    label[0].toUpperCase();


  $("#topAuth").textContent =
    label[0].toUpperCase();


  $("#authButton").textContent =
    user ? "↗" : "＋";

}


/* OPEN AUTH */

function openAuth() {

  if (state.currentUser) {

    const sb = getSupabase();

    sb?.auth.signOut().then(() => {
      toast("Signed out");
    });

  } else {

    $("#authDialog").showModal();

  }

}


$("#authButton").addEventListener(
  "click",
  openAuth
);

$("#topAuth").addEventListener(
  "click",
  openAuth
);


/* SIGN IN / SIGN UP */

$("#toggleAuthMode").addEventListener("click", () => {

  state.authMode =
    state.authMode === "signin"
      ? "signup"
      : "signin";


  $("#authSubmit").innerHTML =
    state.authMode === "signin"
      ? 'Sign in <span>↗</span>'
      : 'Create account <span>↗</span>';


  $("#toggleAuthMode").textContent =
    state.authMode === "signin"
      ? "New here? Create an account"
      : "Already have an account? Sign in";

});


$("#authForm").addEventListener(
  "submit",
  async event => {

    event.preventDefault();

    const sb = getSupabase();

    if (!sb) {

      $("#authMessage").textContent =
        "Configure Supabase URL and publishable key in js/config.js.";

      return;
    }


    const email = $("#authEmail").value;
    const password = $("#authPassword").value;


    const result =
      state.authMode === "signin"

        ? await sb.auth.signInWithPassword({
            email,
            password
          })

        : await sb.auth.signUp({
            email,
            password
          });


    $("#authMessage").textContent =
      result.error?.message ||
      (
        state.authMode === "signup"
          ? "Check your email to confirm your account."
          : "Signed in."
      );


    if (!result.error && state.authMode === "signin") {
      $("#authDialog").close();
    }

  }
);


/* SEARCH FORM */

$("#searchForm").addEventListener(
  "submit",
  event => {

    event.preventDefault();

    runSearch(
      $("#searchInput").value.trim()
    );

  }
);


/* LOAD MORE */

$("#loadMore").addEventListener("click", () => {

  state.catalogPage++;

  loadCatalog(false);

});


/* FILTERS */

$("#sortFilter").addEventListener(
  "change",
  event => {

    state.sort = event.target.value;

    loadCatalog(true);

  }
);


$("#genreFilter").addEventListener(
  "change",
  event => {

    state.genre = event.target.value;

    loadCatalog(true);

  }
);


/* CLOSE DETAIL */

$("#closeDetail").addEventListener(
  "click",
  () => $("#detailDialog").close()
);


/* INITIALIZATION */

(async function init() {

  await setupAuth();

  if (tmdbConfigured()) {
    await loadGenres("movie");
  }

  await loadHome();

  const page = location.hash.slice(1);

  if (
    ["movies", "tv", "watchlist", "ratings"].includes(page)
  ) {
    showPage(page);
  }

})();


/* EDITORIAL SCROLL REVEAL */

const revealObserver = new IntersectionObserver(
  (entries, observer) => {

    entries.forEach(entry => {

      if (entry.isIntersecting) {

        entry.target.classList.add("is-visible");

        observer.unobserve(entry.target);

      }

    });

  },
  {
    threshold: 0.12,
    rootMargin: "0px 0px -35px 0px"
  }
);


function observeEditorialElements(root = document) {

  const selector = `
    .content-section,
    .section-heading,
    .poster-card,
    .page-intro,
    .filter-bar,
    .footer
  `;

  const elements = [];

  if (root.matches?.(selector)) {
    elements.push(root);
  }

  elements.push(
    ...root.querySelectorAll(selector)
  );


  elements.forEach((element, index) => {

    if (element.dataset.revealBound) return;

    element.dataset.revealBound = "1";

    element.classList.add("reveal");

    if (element.classList.contains("poster-card")) {

      element.style.setProperty(
        "--reveal-delay",
        `${(index % 6) * 65}ms`
      );

    }

    revealObserver.observe(element);

  });

}


observeEditorialElements();


/* OBSERVE DYNAMICALLY ADDED POSTERS */

const contentObserver = new MutationObserver(records => {

  records.forEach(record => {

    record.addedNodes.forEach(node => {

      if (node.nodeType === 1) {
        observeEditorialElements(node);
      }

    });

  });

});


[
  "#trendingRow",
  "#popularMovies",
  "#popularTv",
  "#catalogGrid",
  "#searchGrid",
  "#libraryGrid"
].forEach(selector => {

  const element = $(selector);

  if (element) {

    contentObserver.observe(element, {
      childList: true,
      subtree: true
    });

  }

});


/* HERO CURSOR PARALLAX */

const hero = $("#hero");

if (
  hero &&
  matchMedia("(pointer:fine)").matches &&
  !matchMedia("(prefers-reduced-motion: reduce)").matches
) {

  hero.addEventListener("pointermove", event => {

    const rect = hero.getBoundingClientRect();

    const x =
      (event.clientX - rect.left) / rect.width - .5;

    const y =
      (event.clientY - rect.top) / rect.height - .5;


    const backdrop = $("#heroBackdrop");

    backdrop.style.transform =
      `scale(1.055) translate(${x * -9}px, ${y * -7}px)`;

  });


  hero.addEventListener("pointerleave", () => {

    $("#heroBackdrop").style.transform = "";

  });

}