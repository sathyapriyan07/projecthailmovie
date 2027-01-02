const mounted = new WeakMap();

export function mountFlexCarousel(container, cardsMarkup, {
  label = "Film carousel",
  onSelect,
  onActiveChange,
  selectOnAnyCard = false,
  className = ""
} = {}) {
  mounted.get(container)?.();
  if (!cardsMarkup) {
    container.innerHTML = `<p class="empty-state">No titles found in this collection.</p>`;
    return;
  }

  container.classList.add("flex-carousel", ...className.split(/\s+/).filter(Boolean));
  container.setAttribute("role", "region");
  container.setAttribute("aria-roledescription", "carousel");
  container.setAttribute("aria-label", label);
  container.setAttribute("tabindex", "0");
  container.innerHTML = `
    <div class="flex-carousel__viewport">
      <div class="flex-carousel__track">${cardsMarkup}</div>
    </div>
    <div class="flex-carousel__footer">
      <button class="flex-carousel__arrow" type="button" data-direction="-1" aria-label="Previous title">←</button>
      <div class="flex-carousel__caption">
        <span class="flex-carousel__title"></span>
        <span class="flex-carousel__count"></span>
      </div>
      <button class="flex-carousel__arrow" type="button" data-direction="1" aria-label="Next title">→</button>
    </div>
    <span class="flex-carousel__live" aria-live="polite" aria-atomic="true"></span>`;

  const viewport = container.querySelector(".flex-carousel__viewport");
  const cards = [...container.querySelectorAll(".poster-card")];
  const caption = container.querySelector(".flex-carousel__title");
  const counter = container.querySelector(".flex-carousel__count");
  const liveRegion = container.querySelector(".flex-carousel__live");
  const previous = container.querySelector('[data-direction="-1"]');
  const next = container.querySelector('[data-direction="1"]');
  let activeIndex = -1;
  let frame = 0;
  let dragging = false;
  let dragStarted = false;
  let startX = 0;
  let startScroll = 0;
  let suppressClick = false;
  let activePointerId = null;

  const renderActive = (index, delta) => {
    const active = Math.abs(delta) < Math.max(34, cards[index].offsetWidth * 0.3);
    if (!active) {
      if (activeIndex !== -1) {
        activeIndex = -1;
        onActiveChange?.(null, -1);
      }
      return;
    }
    if (index === activeIndex) return;
    activeIndex = index;
    const title = cards[index].querySelector(".poster-info strong")?.textContent || `Title ${index + 1}`;
    const subtitle = cards[index].querySelector(".poster-info small")?.textContent || "";
    caption.replaceChildren(document.createTextNode(title));
    const subline = document.createElement("small");
    subline.textContent = subtitle;
    caption.append(subline);
    counter.textContent = `${String(index + 1).padStart(2, "0")} / ${String(cards.length).padStart(2, "0")}`;
    liveRegion.textContent = `${title}, ${index + 1} of ${cards.length}`;
    previous.disabled = index === 0;
    next.disabled = index === cards.length - 1;
    onActiveChange?.(cards[index], index);
  };

  const updateCards = () => {
    frame = 0;
    const viewportRect = viewport.getBoundingClientRect();
    const center = viewportRect.left + viewportRect.width / 2;
    const maxDistance = Math.max(viewportRect.width * 0.8, 1);
    let nearestIndex = 0;
    let nearestDistance = Infinity;

    cards.forEach((card, index) => {
      const rect = card.getBoundingClientRect();
      const delta = rect.left + rect.width / 2 - center;
      const distance = Math.abs(delta);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
      const curve = Math.min(distance / maxDistance, 1);
      card.style.setProperty("--carousel-y", `${-12 + curve * 35}px`);
      card.style.setProperty("--carousel-rotation", `${Math.max(-3, Math.min(3, delta / maxDistance * 3))}deg`);
      card.style.setProperty("--carousel-scale", `${1 - curve * 0.085}`);
      card.style.setProperty("--carousel-depth", String(100 - Math.round(curve * 40)));
      card.toggleAttribute("data-active", distance < Math.max(34, rect.width * 0.3));
    });

    const activeCard = cards[nearestIndex];
    if (activeCard) {
      const rect = activeCard.getBoundingClientRect();
      renderActive(nearestIndex, rect.left + rect.width / 2 - center);
    }
  };

  const queueUpdate = () => {
    if (!frame) frame = requestAnimationFrame(updateCards);
  };

  const centerCard = (card, behavior = "smooth") => {
    const viewportRect = viewport.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const delta = cardRect.left + cardRect.width / 2 - (viewportRect.left + viewportRect.width / 2);
    viewport.scrollTo({ left: viewport.scrollLeft + delta, behavior });
  };

  const step = direction => {
    const nextIndex = Math.max(0, Math.min(cards.length - 1, (activeIndex < 0 ? 0 : activeIndex) + direction));
    if (cards[nextIndex]) centerCard(cards[nextIndex]);
  };

  const onScroll = () => queueUpdate();
  const onClick = event => {
    if (event.target.closest(".save-quick, .play-trailer")) return;
    const card = event.target.closest(".poster-card");
    if (!card || !container.contains(card)) return;
    event.stopPropagation();
    if (suppressClick) {
      event.preventDefault();
      suppressClick = false;
      return;
    }
    if (selectOnAnyCard) {
      onSelect?.(card, activeIndex);
      return;
    }
    const viewportRect = viewport.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const delta = cardRect.left + cardRect.width / 2 - (viewportRect.left + viewportRect.width / 2);
    if (Math.abs(delta) >= Math.max(34, cardRect.width * 0.3)) {
      centerCard(card);
      return;
    }
    onSelect?.(card, activeIndex);
  };
  const onPointerDown = event => {
    if (event.button !== undefined && event.button !== 0 || event.target.closest("button")) return;
    dragging = true;
    dragStarted = false;
    activePointerId = event.pointerId;
    startX = event.clientX;
    startScroll = viewport.scrollLeft;
    container.setAttribute("data-dragging", "");
  };
  const onPointerMove = event => {
    if (!dragging || event.pointerId !== activePointerId) return;
    const delta = event.clientX - startX;
    if (!dragStarted && Math.abs(delta) > 5) {
      dragStarted = true;
      viewport.setPointerCapture(event.pointerId);
    }
    if (dragStarted) viewport.scrollLeft = startScroll - delta;
  };
  const onPointerUp = event => {
    if (!dragging || event.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    container.removeAttribute("data-dragging");
    if (dragStarted) {
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 250);
    }
  };
  const onWheel = event => {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    event.preventDefault();
    viewport.scrollLeft += event.deltaY;
  };
  const onKeyDown = event => {
    if (event.target.closest("button")) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      step(1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "Home" && cards[0]) {
      event.preventDefault();
      centerCard(cards[0]);
    } else if (event.key === "End" && cards.length) {
      event.preventDefault();
      centerCard(cards[cards.length - 1]);
    } else if ((event.key === "Enter" || event.key === " ") && event.target === container) {
      event.preventDefault();
      if (cards[activeIndex]) onSelect?.(cards[activeIndex], activeIndex);
    }
  };
  const onControlClick = event => {
    const button = event.target.closest("[data-direction]");
    if (button) step(Number(button.dataset.direction));
  };

  viewport.addEventListener("scroll", onScroll, { passive: true });
  viewport.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  viewport.addEventListener("wheel", onWheel, { passive: false });
  container.addEventListener("click", onClick);
  container.addEventListener("keydown", onKeyDown);
  container.addEventListener("click", onControlClick);

  const resizeObserver = new ResizeObserver(queueUpdate);
  resizeObserver.observe(viewport);
  const cleanup = () => {
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    viewport.removeEventListener("scroll", onScroll);
    viewport.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    viewport.removeEventListener("wheel", onWheel);
    container.removeEventListener("click", onClick);
    container.removeEventListener("keydown", onKeyDown);
    container.removeEventListener("click", onControlClick);
    container.removeAttribute("data-dragging");
  };

  mounted.set(container, cleanup);
  requestAnimationFrame(() => {
    if (cards[0]) centerCard(cards[0], "auto");
    queueUpdate();
  });
}
