export function DocumentFields({ categories, d }: { categories: { id: string; name: string }[]; d?: { title: string; categoryId: string; description: string | null; audience: string; isEmergency: boolean; language: string; tags: string[] } }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block sm:col-span-2"><span className="label">Title</span><input name="title" className="input" required defaultValue={d?.title} /></label>
      <label className="block"><span className="label">Category</span>
        <select name="categoryId" className="input" required defaultValue={d?.categoryId ?? ""}>
          <option value="" disabled>Choose…</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="block"><span className="label">Who can read it</span>
        <select name="audience" className="input" defaultValue={d?.audience ?? "ALL_STAFF"}><option value="ALL_STAFF">All staff, including employees in the portal</option><option value="MANAGEMENT">Management only</option></select>
      </label>
      <label className="block"><span className="label">Language</span><input name="language" className="input" defaultValue={d?.language ?? "en"} /></label>
      <label className="block"><span className="label">Tags (comma-separated)</span><input name="tags" className="input" defaultValue={d?.tags.join(", ")} /></label>
      <label className="block sm:col-span-2"><span className="label">Description</span><textarea name="description" rows={2} className="input" defaultValue={d?.description ?? ""} /></label>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="isEmergency" defaultChecked={d?.isEmergency} /> Emergency information (always shown first, also when the Safety Hub is switched off)</label>
    </div>
  );
}
