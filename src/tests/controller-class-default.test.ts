import type { ControllerClass } from "../index";

type HasStringIndex<T> = string extends keyof T ? true : false;

export const bareInstanceIsIndexable: HasStringIndex<
  InstanceType<ControllerClass>
> = false;
