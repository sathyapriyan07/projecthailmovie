import {
  tmdb,
  imageUrl,
  titleOf,
  yearOf,
  mediaTypeOf
} from "./services/tmdb.js";

const $ = selector => document.querySelector(selector);
const state = {
  catalogType: "movie",
  catalogPage: 1,
  catalogLoading: false,
  selected: null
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
  return yearOf(item) || "Release date TBA";
}

function toast(message) {
  const element = $("#toast");
  if (!element) return;
  element.textContent = message;
  element.classList.add("show");
  window.clearTimeout(toast.timeout);
  toast.timeout = window.setTimeout(() => element.classList.remove("show"), 4000);
}

function observeEditorialElements() {}

function navigate(page) {
  const pageIds = {
    home: "homePage",
    movies: "catalogPage",
    tv: "catalogPage",
    search: "searchPage",
    watchlist: "libraryPage",
    detail: "detailPage",
    people: "peoplePage",
    ratings: "ratingsPage"
  };
  const pageId = pageIds[page] || pageIds.home;
  document.querySelectorAll(".page").forEach(element => {
    element.classList.toggle("active", element.id === pageId);
  });
  document.querySelectorAll("[data-page]").forEach(element => {
    element.classList.toggle("active", element.dataset.page === page);
  });
  const sectionName = $("#currentSection");
  if (sectionName) sectionName.textContent = page.toUpperCase();
  if (page === "movies" || page === "tv") {
    state.catalogType = page === "tv" ? "tv" : "movie";
    state.catalogPage = 1;
    loadCatalog(true);
  } else if (page === "people") {
    loadPeople();
  } else if (page === "watchlist") {
    renderWatchlist();
  }
  if (page === "home") window.location.hash = "home";
  else window.location.hash = page;
}

function renderPoster(item) {
  const type = mediaTypeOf(item);
  return `
    <article class="poster-card" data-id="${item.id}" data-type="${type}">
      <div class="poster-wrap">
        <img loading="lazy"
          src="${imageUrl(item.poster_path, "w500") || "https://placehold.co/500x750/171a20/777?text=No+Poster"}"
          alt="${escapeHtml(titleOf(item))}">
        <span class="poster-rating">★ ${Number(item.vote_average || 0).toFixed(1)}</span>
      </div>
      <div class="poster-info">
        <strong>${escapeHtml(titleOf(item))}</strong>
        <small>${escapeHtml(yearText(item))}</small>
      </div>
    </article>`;
}

function renderPeople(items) {
  return items.map(person => `
    <article class="poster-card" data-person="${person.id}">
      <div class="poster-wrap">
        <img loading="lazy"
          src="${imageUrl(person.profile_path, "w500") || "https://placehold.co/500x750/171a20/777?text=No+Image"}"
          alt="${escapeHtml(person.name)}">
      </div>
      <div class="poster-info">
        <strong>${escapeHtml(person.name)}</strong>
        <small>${escapeHtml(person.known_for_department || "Performer")}</small>
      </div>
    </article>`).join("");
}

function renderWatchlist() {
  const container = $("#libraryGrid");
  if (!container) return;
  try {
    const saved = JSON.parse(localStorage.getItem("frame-watchlist") || "[]");
    container.innerHTML = saved.length
      ? saved.map(renderPoster).join("")
      : '<p class="empty-state">Your watchlist is empty. Add a title from its detail page.</p>';
  } catch (error) {
    showRequestError(container, error);
  }
}

function saveItem(id, type, item) {
  try {
    const saved = JSON.parse(localStorage.getItem("frame-watchlist") || "[]");
    const existingIndex = saved.findIndex(entry =>
      String(entry.id) === String(id) && entry.media_type === type
    );
    if (existingIndex >= 0) {
      saved.splice(existingIndex, 1);
      toast("Removed from your watchlist.");
    } else {
      saved.unshift({ ...item, media_type: type });
      toast("Added to your watchlist.");
    }
    localStorage.setItem("frame-watchlist", JSON.stringify(saved));
    if ($("#libraryPage")?.classList.contains("active")) renderWatchlist();
  } catch (error) {
    console.error(error);
    toast("Could not update your watchlist in this browser.");
  }
}

function showRequestError(container, error) {
  console.error(error);
  if (container) {
    container.innerHTML = `<p class="empty-state">Could not load TMDB data. ${escapeHtml(error.message || "Check your TMDB API token and connection, then try again.")}</p>`;
  }
}

async function loadRow(endpoint, elementId) {
  const container = document.getElementById(elementId);
  if (!container) return;
  try {
    const data = await tmdb(endpoint, { language: "en-US", page: 1 });
    const items = (data.results || []).filter(item =>
      item.poster_path && ["movie", "tv"].includes(mediaTypeOf(item))
    );
    container.innerHTML = items.map(renderPoster).join("") || '<p class="empty-state">No titles found.</p>';
  } catch (error) {
    showRequestError(container, error);
  }
}

async function loadHome() {
  await Promise.all([
    loadRow("/trending/all/week", "trendingRow"),
    loadRow("/movie/popular", "popularMovies"),
    loadRow("/tv/popular", "popularTv")
  ]);
  const first = $("#trendingRow .poster-card");
  if (!first) return;
  const id = first.dataset.id;
  const type = first.dataset.type;
  const title = first.querySelector(".poster-info strong")?.textContent || "Discover something new.";
  $("#heroTitle").textContent = title;
  $("#heroDetails").onclick = () => openDetails(id, type);
  const poster = first.querySelector("img")?.src;
  if (poster) $("#heroBackdrop").style.backgroundImage = `url("${poster}")`;
}

async function loadGenres() {
  const select = $("#genreFilter");
  if (!select || (select.options.length > 1 && select.dataset.type === state.catalogType)) return;
  try {
    const data = await tmdb(`/genre/${state.catalogType}/list`, { language: "en-US" });
    select.innerHTML = '<option value="">All genres</option>' +
      (data.genres || []).map(genre =>
        `<option value="${genre.id}">${escapeHtml(genre.name)}</option>`
      ).join("");
    select.dataset.type = state.catalogType;
  } catch (error) {
    console.error(error);
  }
}

async function loadCatalog(reset = false) {
  const container = $("#catalogGrid");
  if (!container || state.catalogLoading) return;
  if (reset) {
    state.catalogPage = 1;
    container.innerHTML = '<div class="loading-line">Loading collection…</div>';
  }
  state.catalogLoading = true;
  try {
    await loadGenres();
    const params = {
      language: "en-US",
      page: state.catalogPage,
      sort_by: $("#sortFilter")?.value || "popularity.desc",
      with_genres: $("#genreFilter")?.value || undefined
    };
    const data = await tmdb(`/discover/${state.catalogType}`, params);
    const results = (data.results || []).filter(item => item.poster_path);
    const markup = results.map(renderPoster).join("");
    if (reset) container.innerHTML = markup || '<p class="empty-state">No titles found.</p>';
    else container.insertAdjacentHTML("beforeend", markup);
    const count = $("#resultCount");
    if (count) count.textContent = `${data.total_results || 0} titles`;
    state.catalogPage += 1;
  } catch (error) {
    showRequestError(container, error);
  } finally {
    state.catalogLoading = false;
  }
}

async function searchTitles(query) {
  const container = $("#searchGrid");
  const description = $("#searchDescription");
  if (!container) return;
  container.innerHTML = '<div class="loading-line">Searching…</div>';
  if (description) description.textContent = `Results for “${query}”.`;
  navigate("search");
  try {
    const data = await tmdb("/search/multi", {
      query,
      language: "en-US",
      include_adult: false
    });
    const results = (data.results || []).filter(item =>
      ["movie", "tv"].includes(item.media_type) && item.poster_path
    );
    container.innerHTML = results.map(renderPoster).join("") ||
      '<p class="empty-state">No matching movies or series found.</p>';
  } catch (error) {
    showRequestError(container, error);
  }
}

async function loadPeople() {
  const container = $("#peopleGrid");
  if (!container || container.dataset.loaded === "true") return;
  try {
    const data = await tmdb("/person/popular", { language: "en-US", page: 1 });
    container.innerHTML = renderPeople(data.results || []);
    container.dataset.loaded = "true";
  } catch (error) {
    showRequestError(container, error);
  }
}

function bindApp() {
  document.querySelectorAll("[data-page]").forEach(link => {
    link.addEventListener("click", event => {
      event.preventDefault();
      navigate(link.dataset.page);
    });
  });

  $("#searchForm")?.addEventListener("submit", event => {
    event.preventDefault();
    const query = $("#searchInput").value.trim();
    if (query) searchTitles(query);
  });
  $("#genreFilter")?.addEventListener("change", () => loadCatalog(true));
  $("#sortFilter")?.addEventListener("change", () => loadCatalog(true));
  $("#loadMore")?.addEventListener("click", () => loadCatalog());

  document.addEventListener("click", event => {
    const person = event.target.closest("[data-person]");
    if (person) {
      openPerson(Number(person.dataset.person));
      return;
    }
    const card = event.target.closest(".poster-card[data-id]");
    if (card) openDetails(card.dataset.id, card.dataset.type);
  });

  loadHome();
}

bindApp();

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
    toast(error.message || "Unable to load title details.");
  }
}


/* ==========================================
   DETAIL PAGE RENDERER
========================================== */

function renderDetailPage(data, type) {
  const isMovie = type === "movie";

  const title = titleOf(data);

  const backdrop = imageUrl(
    data.backdrop_path || data.poster_path,
    "original"
  );

  const posterImage = imageUrl(
    data.poster_path,
    "w500"
  );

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

  const trailer = findTrailer(data.videos?.results || []);

  const companies = data.production_companies || [];

  const recommendations =
    data.recommendations?.results?.length
      ? data.recommendations.results
      : data.similar?.results || [];

  const contentRating = getContentRating(data, type);


  $("#detailContent").innerHTML = `

    <!-- DETAIL HERO -->

    <section
      class="movie-detail-hero"
      style="--detail-backdrop: url('${backdrop}')"
    >

      <div class="movie-detail-overlay"></div>

      <div class="movie-detail-inner">

        <div class="movie-detail-poster">

          <img
            src="${posterImage || "https://placehold.co/500x750/171a20/777?text=No+Poster"}"
            alt="${escapeHtml(title)} poster"
          >

          <div class="poster-detail-rating">
            ★ ${rating}
          </div>

        </div>


        <div class="movie-detail-information">

          <div class="eyebrow muted">
            FRAME ORIGINAL COLLECTION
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
              trailer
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


        <div class="cast-grid">

          ${
            cast.slice(0, 20).map(person => `
              <article
                class="cast-card"
                data-person="${person.id}"
              >

                <div class="cast-image">

                  <img
                    loading="lazy"
                    src="${
                      imageUrl(person.profile_path, "w185") ||
                      "https://placehold.co/300x400/171a20/777?text=No+Image"
                    }"
                    alt="${escapeHtml(person.name)}"
                  >

                </div>

                <div class="cast-info">

                  <strong>
                    ${escapeHtml(person.name)}
                  </strong>

                  <small>
                    ${escapeHtml(person.character || "Unknown role")}
                  </small>

                </div>

              </article>
            `).join("")
          }

        </div>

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


        <div class="crew-grid">

          ${renderCrewGroup("Director", directors)}

          ${renderCrewGroup("Writers", writers)}

          ${renderCrewGroup("Producers", producers)}

        </div>

      </section>


      <!-- TRAILER -->

      ${
        trailer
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


  /* CAST CLICK */

  $("#detailContent")
    .querySelectorAll("[data-person]")
    .forEach(element => {

      element.addEventListener("click", () => {

        openPerson(
          Number(element.dataset.person)
        );

      });

    });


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


/* ==========================================
   CREW GROUP
========================================== */

function renderCrewGroup(label, people) {

  const uniquePeople = [
    ...new Map(
      people.map(person => [
        person.id,
        person
      ])
    ).values()
  ].slice(0, 8);


  return `

    <div class="crew-group">

      <div class="crew-group-title">
        ${label}
      </div>

      ${
        uniquePeople.length
          ? uniquePeople.map(person => `
              <div
                class="crew-person"
                data-person="${person.id}"
              >

                <div class="crew-avatar">

                  <img
                    loading="lazy"
                    src="${
                      imageUrl(person.profile_path, "w185") ||
                      "https://placehold.co/100x100/171a20/777?text=No+Image"
                    }"
                    alt=""
                  >

                </div>

                <div>

                  <strong>
                    ${escapeHtml(person.name)}
                  </strong>

                  <small>
                    ${escapeHtml(person.job || label)}
                  </small>

                </div>

              </div>
            `).join("")
          : `
              <p class="crew-empty">
                Information unavailable.
              </p>
            `
      }

    </div>

  `;

}


/* ==========================================
   PERSON DETAIL
========================================== */

async function openPerson(id) {

  try {
    navigate("detail");

    const person = await tmdb(
      `/person/${id}`,
      {
        language: "en-US",
        append_to_response: "combined_credits,images"
      }
    );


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

          <img
            src="${
              imageUrl(person.profile_path, "h632") ||
              "https://placehold.co/400x600/171a20/777?text=No+Image"
            }"
            alt="${escapeHtml(person.name)}"
          >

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


    observeEditorialElements($("#detailContent"));

    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });


  } catch (error) {

    toast(error.message || "Unable to load person details.");

  }

}