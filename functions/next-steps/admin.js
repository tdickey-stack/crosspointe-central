import {listWorkflows, saveWorkflow, validateWorkflow,
  WorkflowError} from "./workflows.js";

export function createWorkflowAdmin({db, permissionFor, catalog,
  env = process.env}) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    try {
      if (!["GET", "POST"].includes(request.method)) {
        throw new WorkflowError(405, "Use GET or POST.");
      }
      const permission = await permissionFor(request);
      if (!["view", "propose", "edit", "approve", "admin"]
          .includes(permission) ||
          (request.method === "POST" && permission !== "admin")) {
        throw new WorkflowError(403,
            "Your Integrations access does not allow this action.");
      }
      if (request.method === "GET") {
        const kind = request.query?.catalog;
        if (kind && !["forms", "fields", "keywords"].includes(kind)) {
          throw new WorkflowError(400, "Unknown workflow catalog.");
        }
        const result = kind ? await catalog(kind, request.query.formId) :
          {workflows: await listWorkflows(db, env)};
        response.status(200).json(result);
        return;
      }
      const proposed = validateWorkflow(request.body?.workflow);
      if (proposed.enabled) {
        const [{fields}, {keywords}] = await Promise.all([
          catalog("fields", proposed.formId), catalog("keywords"),
        ]);
        if (!fields.some((field) => field.id === proposed.phoneFieldId)) {
          throw new WorkflowError(400,
              "Select a phone question belonging to this form.");
        }
        if (!keywords.some((item) => item.keyword === proposed.keyword &&
            (!item.accountNumber ||
            item.accountNumber === proposed.accountNumber))) {
          throw new WorkflowError(400,
              "Select an active Clearstream keyword for this sending number.");
        }
      }
      const workflow = await saveWorkflow(db, request.body, env);
      response.status(200).json({workflow});
    } catch (error) {
      const status = error instanceof WorkflowError ? error.status :
        [400, 401, 403].includes(error.status) ? error.status : 503;
      response.status(status).json({error: status === 503 ?
        "Central could not reach the workflow settings or provider. " +
        "Please try again." :
        error.message});
    }
  };
}
