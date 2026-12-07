import PageBreadCrumb from './PageBreadCrumb'

export default function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return <>
    <PageBreadCrumb pageTitle={title} />
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl break-words sm:text-title-sm font-semibold tracking-tight text-gray-800 dark:text-white/90">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm leading-6 text-gray-500 dark:text-gray-400">{description}</p>}
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:gap-3">{actions}</div>}
    </div>
  </>
}
