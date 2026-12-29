import assert from "node:assert";
import { get } from "node:http";
import { PassThrough } from "node:stream";
import { MakeParameterAndPropertyDecorator } from "@antelopejs/interface-core/decorators";
import {
  Context,
  Controller,
  Get,
  GetControllerInstance,
  HTTPResult,
  MultiParameter,
  Parameter,
  Post,
  Postfix,
  RawBody,
  type RequestContext,
  Result,
  SetParameterProvider,
  Transform,
  WriteStream,
} from "../index";

import { FetchTest, SpyMethod, spyOf, URL_BASE } from "./fetch-test";
import { isRequestContext } from "./request-context";

const ConstantProvider = MakeParameterAndPropertyDecorator(
  (target, key, index, value: any) =>
    SetParameterProvider(target, key, index, () => value),
);

export class TestExecutionController1 extends Controller(
  "/execution/controller1",
) {
  @ConstantProvider("Ok")
  declare prop: string;

  @Get()
  testProperty() {
    return this.prop;
  }
}

export class TestExecutionController2 extends Controller(
  "/execution/controller2",
) {
  @Get()
  @SpyMethod()
  testProviderContext(@Context() _ctx: RequestContext) {}

  @Post()
  @SpyMethod()
  testProviderRawBody(@RawBody() _body: Buffer) {}

  @Get("testProviderParameterParam/:key")
  testProviderParameterParam(@Parameter("key", "param") param: string) {
    return param;
  }

  @Get()
  testProviderParameterHeader(@Parameter("key", "header") param: string) {
    return param;
  }

  @Get()
  testProviderParameterQuery(
    @Parameter("key", "query") param: string | true | undefined,
  ) {
    return param;
  }

  @Get()
  @SpyMethod()
  testProviderMultiParameterHeader(
    @MultiParameter("key", "header") _params: string[],
  ) {}

  @Get()
  testProviderMultiParameterQuery(
    @MultiParameter("key", "query") params: string[],
  ) {
    return params;
  }

  @Get()
  @SpyMethod()
  testProviderWriteStream(@WriteStream() param: PassThrough) {
    param.write("Ok");
    param.end();
  }

  @Get()
  testProviderResult() {
    return "Ok";
  }

  @Postfix("get", "testProviderResult")
  @SpyMethod()
  testProviderResultPostfix(@Result() _res: string) {}

  @Get()
  testModifierTransform(
    @ConstantProvider("O")
    @Transform((_ctx, val) => `${String(val)}k`)
    param: string,
  ) {
    return param;
  }
}

export class TestExecutionController3 extends Controller(
  "/execution/controller3",
) {
  @Get()
  testReturned() {
    const res = new HTTPResult(201, "Ok", "text/plain");
    res.addHeader("key", "Ok");
    return res;
  }

  @Get()
  testThrow() {
    throw new HTTPResult();
  }

  @Postfix("get", "testConsistency")
  testConsistencyPrefix(@Result() res: HTTPResult) {
    res.addHeader("key1", "Ok");
  }

  @Get()
  testConsistency(@Result() res: HTTPResult) {
    res.addHeader("key2", "Ok");
    res.setStatus(200);
    res.setBody("Ok", "text/plain");
    return res;
  }

  @Postfix("get", "testConsistency")
  testConsistencyPostfix(@Result() res: HTTPResult) {
    res.addHeader("key3", "Ok");
  }

  @Get()
  async testControllerInstance(@Context() ctx: RequestContext) {
    const controller1 = await GetControllerInstance(
      TestExecutionController1,
      ctx,
    );
    return controller1.prop;
  }
}

function parameterProviderTests(): void {
  FetchTest("Parameter (param)", {
    route: "/execution/controller2/testProviderParameterParam/Ok",
    status: 200,
    result: "Ok",
  });

  FetchTest("Parameter (header)", {
    route: "/execution/controller2/testProviderParameterHeader",
    status: 200,
    prepare(init) {
      init.headers = { key: "Ok" };
    },
    result: "Ok",
  });

  FetchTest("Parameter (query)", {
    route: "/execution/controller2/testProviderParameterQuery?key=Ok",
    status: 200,
    result: "Ok",
  });

  it("MultiParameter (header) keeps each line of a repeated header", async () => {
    await new Promise<void>((resolve, reject) => {
      get(
        `${URL_BASE}/execution/controller2/testProviderMultiParameterHeader`,
        { headers: { key: ["a, b", "c"] } },
        (response) => {
          response.resume();
          resolve();
        },
      ).on("error", reject);
    });

    const values: unknown = spyOf(
      TestExecutionController2,
      "testProviderMultiParameterHeader",
    ).lastCall.args[0];
    assert.deepEqual(values, ["a, b", "c"]);
  });

  FetchTest("MultiParameter (query)", {
    route:
      "/execution/controller2/testProviderMultiParameterQuery?key=Ok1&key=Ok2",
    status: 200,
    result: '["Ok1","Ok2"]',
  });
}

function httpResultTests(): void {
  FetchTest("Returned HTTPResult", {
    route: "/execution/controller3/testReturned",
    status: 201,
    result: "Ok",
    postCheck(res) {
      assert.equal(res.headers.get("key"), "Ok", "Header value");
    },
  });

  FetchTest("Throw", {
    route: "/execution/controller3/testThrow",
    status: 200,
  });

  FetchTest("Prefix/Postfix Consistency", {
    route: "/execution/controller3/testConsistency",
    status: 200,
    result: "Ok",
    postCheck(res) {
      assert.equal(res.headers.get("key1"), "Ok", "Prefix Header value");
      assert.equal(res.headers.get("key2"), "Ok", "Handler Header value");
      assert.equal(res.headers.get("key3"), "Ok", "Postfix Header value");
    },
  });
}

describe("Execution", () => {
  FetchTest("Property Access", {
    route: "/execution/controller1/testProperty",
    status: 200,
    result: "Ok",
  });

  FetchTest("GetControllerInstance", {
    route: "/execution/controller3/testControllerInstance",
    status: 200,
    result: "Ok",
  });

  describe("Providers", () => {
    FetchTest("Context", {
      route: "/execution/controller2/testProviderContext",
      status: 200,
      postCheck() {
        const res: unknown = spyOf(
          TestExecutionController2,
          "testProviderContext",
        ).lastCall.args[0];
        assert(isRequestContext(res), "Context is a request context");
        assert.equal(
          res.url.pathname,
          "/execution/controller2/testProviderContext",
          "Context request URL",
        );
        assert(res.rawRequest, "Context object");
      },
    });

    FetchTest("RawBody", {
      route: "/execution/controller2/testProviderRawBody",
      method: "POST",
      status: 200,
      prepare(init) {
        init.body = "Test";
      },
      postCheck() {
        const res: unknown = spyOf(
          TestExecutionController2,
          "testProviderRawBody",
        ).lastCall.args[0];
        assert(Buffer.isBuffer(res), "Buffer object");
        assert.equal(res.toString(), "Test");
      },
    });

    parameterProviderTests();

    FetchTest("Result", {
      route: "/execution/controller2/testProviderResult",
      status: 200,
      postCheck() {
        const res: unknown = spyOf(
          TestExecutionController2,
          "testProviderResultPostfix",
        ).lastCall.args[0];
        assert(res instanceof HTTPResult, "HTTPResult object");
        assert.equal(res.getBody(), "Ok", "HTTPResult value");
      },
    });

    FetchTest("WriteStream", {
      route: "/execution/controller2/testProviderWriteStream",
      status: 200,
      result: "Ok",
      postCheck() {
        const res: unknown = spyOf(
          TestExecutionController2,
          "testProviderWriteStream",
        ).lastCall.args[0];
        assert(res instanceof PassThrough, "Stream object");
      },
    });
  });

  describe("Modifiers", () => {
    FetchTest("Transform", {
      route: "/execution/controller2/testModifierTransform",
      status: 200,
      result: "Ok",
    });
  });

  describe("HTTPResult", () => {
    httpResultTests();
  });
});
