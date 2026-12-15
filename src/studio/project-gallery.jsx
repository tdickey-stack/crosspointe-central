import React, {useEffect, useMemo, useRef, useState} from "react";
import {StudioPreview} from "./previews.jsx";
import {ProjectActions} from "./project-library.jsx";
import {getSocialProjectSlides, getTemplateById, isDocumentProject} from "./templates.js";
import "./project-gallery.css";

const viewKey = "crosspointeStudioProjectView";
const batchSize = 12;
const dateFormat = new Intl.DateTimeFormat(undefined, {month: "short", day: "numeric", year: "numeric"});

function preferredView() {
  try {
    return window.localStorage.getItem(viewKey) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

function GalleryIcon({name}) {
  const paths = {
    search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6",
    grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    list: "M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12",
    folder: "M3 19V5h7l3 3h8v11H3Z",
    delete: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
    leave: "M11 3H4v18h7m-1-9h11m-5-5 5 5-5 5",
  };
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

// Keep a damaged preview from blocking access to this or other projects.
class PreviewBoundary extends React.Component {
  state = {failed: false};
  static getDerivedStateFromError() {
    return {failed: true};
  }
  render() {
    return this.state.failed ? <span>Preview unavailable</span> : this.props.children;
  }
}

const ProjectThumbnail = React.memo(function ProjectThumbnail({project}) {
  const frame = useRef(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    // Live previews install layout observers and may load large photos.
    const observer = new IntersectionObserver((entries) => setVisible(entries[entries.length - 1].isIntersecting), {
      rootMargin: "320px 0px",
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="studio-gallery-preview" ref={frame} aria-hidden="true" inert>
      {visible && (
        <PreviewBoundary key={project.updatedAt}>
          {(isDocumentProject(project) ? project.pages?.[0] : project.content)
            ? <StudioPreview project={project} previewRef={null} />
            : <span>Preview unavailable</span>}
        </PreviewBoundary>
      )}
    </div>
  );
});

function describeProject(project) {
  if (isDocumentProject(project)) {
    const count = project.pages?.length || 0;
    return `Document · ${count} ${count === 1 ? "page" : "pages"}`;
  }
  if (project.postMode === "carousel") {
    const count = getSocialProjectSlides(project).length;
    return `Carousel · ${count} ${count === 1 ? "slide" : "slides"}`;
  }
  return getTemplateById(project.templateId).name;
}

function ProjectCard({project, library, onOpen, onMove, onDuplicate, onDelete}) {
  const folder = library.folderFor(project.id);
  const showFolder = folder && library.selectedId === null;
  const incoming = project.shared || folder?.incoming;
  const updated = new Date(project.updatedAt);
  const name = project.name || "Untitled project";
  return (
    <li className="studio-gallery-card">
      <ProjectThumbnail project={project} />
      <div className="studio-gallery-info">
        <button type="button" className="studio-gallery-open" title={name} onClick={() => onOpen(project.id)}>
          <span>{name}</span>
        </button>
        <div className="studio-gallery-details">
          {describeProject(project)} · <span>{project.status || "draft"}</span>
        </div>
        {(showFolder || incoming || folder?.shareId) && (
          <div className="studio-gallery-location">
            {showFolder && <><GalleryIcon name="folder" /><span>{folder.name}</span></>}
            {(incoming || folder?.shareId) && <strong>{incoming ? "Shared with you" : "Shared"}</strong>}
          </div>
        )}
      </div>
      <div className="studio-gallery-footer">
        <div className="studio-gallery-date">
          {project.updatedAt && Number.isFinite(updated.getTime()) && (
            <time dateTime={updated.toISOString()}>
              <span className="studio-visually-hidden">Updated </span>{dateFormat.format(updated)}
            </time>
          )}
        </div>
        <ProjectActions project={project} library={library} onMove={onMove} onDuplicate={onDuplicate} />
        {onDelete && (
          <button type="button" className="studio-project-action studio-gallery-remove"
            aria-label={`${incoming ? "Leave" : "Delete"} ${name}`}
            title={incoming ? "Leave shared project" : "Delete project"} onClick={() => onDelete(project.id)}>
            <GalleryIcon name={incoming ? "leave" : "delete"} />
          </button>
        )}
      </div>
    </li>
  );
}

export function ProjectGallery({
  projects, library, onOpen, onMove, onDuplicate, onDelete, canCreate, canDelete,
}) {
  const [view, setView] = useState(preferredView);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(batchSize);
  const search = useRef(null);
  const results = useRef(null);
  const updateSearch = (value) => {
    setQuery(value);
    setLimit(batchSize);
  };
  useEffect(() => updateSearch(""), [library.selectedId]);
  useEffect(() => {
    if (limit > batchSize) {
      results.current?.children[limit - batchSize]?.querySelector(".studio-gallery-open")?.focus();
    }
  }, [limit]);
  const changeView = (value) => {
    setView(value);
    try {
      window.localStorage.setItem(viewKey, value);
    } catch {
      // The view still works for this session when storage is blocked.
    }
  };
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter((project) => {
      const folder = library.folderFor(project.id);
      const template = getTemplateById(project.pages?.[0]?.templateId || project.templateId);
      return [
        project.name, project.content?.title, project.pages?.[0]?.content?.title,
        folder?.name, folder?.slug, template.name, template.kind, describeProject(project),
      ].some((label) => typeof label === "string" && label.toLowerCase().includes(needle));
    });
  }, [library, projects, query]);
  return (
    <div className="studio-gallery">
      <div className="studio-gallery-toolbar">
        <label className="studio-gallery-search">
          <GalleryIcon name="search" />
          <input type="search" aria-label="Search projects" placeholder="Search projects"
            ref={search} value={query} onChange={(event) => updateSearch(event.target.value)} />
        </label>
        <span role="status" className="studio-gallery-count">
          {matches.length > limit && `${limit} of `}{matches.length} {matches.length === 1 ? "project" : "projects"}
        </span>
        <div className="studio-gallery-switch" role="group" aria-label="Project view">
          {["grid", "list"].map((mode) => (
            <button type="button" key={mode} aria-pressed={view === mode}
              title={mode === "grid" ? "Grid view" : "List view"}
              aria-label={mode === "grid" ? "Grid view" : "List view"} onClick={() => changeView(mode)}>
              <GalleryIcon name={mode} />
            </button>
          ))}
        </div>
      </div>
      {matches.length ? (
        <ul ref={results} className={`studio-gallery-results is-${view}`} aria-label="Projects">
          {matches.slice(0, limit).map((project) => (
            <ProjectCard key={project.id} project={project} library={library} onOpen={onOpen}
              onMove={onMove} onDuplicate={onDuplicate}
              onDelete={(canDelete ? canDelete(project) : canCreate) ? onDelete : null} />
          ))}
        </ul>
      ) : (
        <div className="studio-gallery-empty">
          No matching projects
          <button type="button" className="studio-button is-secondary"
            onClick={() => { updateSearch(""); search.current.focus(); }}>Clear search</button>
        </div>
      )}
      {matches.length > limit && (
        <button type="button" className="studio-button is-secondary studio-gallery-more"
          onClick={() => setLimit(limit + batchSize)}>Show more projects</button>
      )}
    </div>
  );
}
