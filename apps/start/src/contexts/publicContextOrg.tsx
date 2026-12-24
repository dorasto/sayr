import type { schema } from "@repo/database";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import useServerEventsPublic from "@/lib/serverEventsPublic";

interface ContextType {
	organization: schema.OrganizationWithMembers;
	serverEvents: ReturnType<typeof useServerEventsPublic>;
	setOrganization: (newVaule: ContextType["organization"]) => void;
	tasks: schema.TaskWithLabels[];
	setTasks: (newValue: ContextType["tasks"]) => void;
	labels: schema.labelType[];
	setLabels: (newValue: ContextType["labels"]) => void;
	categories: schema.categoryType[];
	setCategories: (newValue: ContextType["categories"]) => void;
	issueTemplates: schema.issueTemplateWithRelations[];
	/** The public knowledge base is on and has at least one public article (SAY-126). */
	hasKnowledgeBase: boolean;
}

const RootContext = createContext<ContextType | undefined>(undefined);

export function PublicOrganizationProvider({
	children,
	organization,
	labels,
	categories,
	issueTemplates,
	hasKnowledgeBase,
}: {
	children: ReactNode;
	organization: ContextType["organization"];
	labels: ContextType["labels"];
	categories: ContextType["categories"];
	issueTemplates: ContextType["issueTemplates"];
	hasKnowledgeBase: boolean;
}) {
	const { value: NewOrganization, setValue: setOrganization } = useStateManagement("organization", organization);
	const { value: NewTasks, setValue: setTasks } = useStateManagement<schema.TaskWithLabels[]>("tasks", []);
	const { value: NewLabels, setValue: setLabels } = useStateManagement("labels", labels);
	const { value: NewCategories, setValue: setCategories } = useStateManagement("categories", categories);
	const serverEvents = useServerEventsPublic({
		organization,
		setOrganization,
	});

	useEffect(() => setLabels(labels), [labels, setLabels]);
	useEffect(() => setCategories(categories), [categories, setCategories]);

	return (
		<RootContext.Provider
			value={{
				organization: NewOrganization,
				serverEvents,
				setOrganization,
				tasks: NewTasks,
				setTasks,
				labels: NewLabels,
				setLabels,
				categories: NewCategories,
				setCategories,
				issueTemplates,
				hasKnowledgeBase,
			}}
		>
			{children}
		</RootContext.Provider>
	);
}

export function usePublicOrganizationLayout() {
	const context = useContext(RootContext);
	if (context === undefined) {
		throw new Error("usePublicOrganizationLayout must be used within a PublicOrganizationProvider");
	}
	return context;
}

/** The public org context, or `undefined` outside the public portal (for components shared with admin). */
export function usePublicOrganizationLayoutOptional() {
	return useContext(RootContext);
}
