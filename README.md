[![bugsplat-github-banner-basic-outline](https://user-images.githubusercontent.com/20464226/149019306-3186103c-5315-4dad-a499-4fd1df408475.png)](https://bugsplat.com)
<br/>
# <div align="center">BugSplat</div> 
### **<div align="center">Crash and error reporting built for busy developers.</div>**
<div align="center">
    <a href="https://twitter.com/BugSplatCo">
        <img alt="Follow @bugsplatco on Twitter" src="https://img.shields.io/twitter/follow/bugsplatco?label=Follow%20BugSplat&style=social">
    </a>
    <a href="https://discord.gg/K4KjjRV5ve">
        <img alt="Join BugSplat on Discord" src="https://img.shields.io/discord/664965194799251487?label=Join%20Discord&logo=Discord&style=social">
    </a>
</div>

## 👋 Introduction

BugSplat-js is a JavaScript error-reporting system for web applications. Before continuing with the tutorial, please make sure you have completed the following checklist:
* [Sign Up](https://app.bugsplat.com/v2/sign-up) as a new BugSplat user.
* [Log In](https://app.bugsplat.com/auth0/login) using your email address.

## 🏗 Installation

Install `bugsplat` via npm. This package currently requires Node.js 18 or later.

```sh
npm i bugsplat --save
```

If you need to use a version of Node.js older than 18, you can install bugsplat@7.1.4.

## ⚙️ Configuration

Depending on your project's module system, you can either `import` or `require` BugSplat:

### ESM
```ts
import { BugSplat } from 'bugsplat';
```

### CommonJS
```ts
const { BugSplat } = require('bugsplat');
```

### Node.js
Node.js programs import the same client from `bugsplat/node`, which adds file attachments read from disk and a helper that exits the process after the report is posted:
```ts
import { BugSplatNode } from 'bugsplat/node';

const bugsplat = new BugSplatNode(database, application, version);
bugsplat.setDefaultAdditionalFilePaths(['/var/log/my-app.log']);

process.on('uncaughtException', (error) => bugsplat.postAndExit(error));
process.on('unhandledRejection', (reason) => bugsplat.post(reason as Error));
```

`post()` and `postFeedback()` accept `additionalFilePaths` alongside the usual options. Files are uploaded under their base name; missing files are skipped, as are files that would push the upload past 10 MB.

Create a new instance of the BugSplat class with the name of your BugSplat database, the name of your application and the version of your application:
```ts
const bugsplat = new BugSplat(database, application, version);
```

Listen for `window.onerror` events and post them to BugSplat:
```ts
window.onerror = async (event, source, lineno, colno, error) => {
  await bugsplat.post(error);
}
```

Also listen for `window.unhandledpromiserejection` events and post them to BugSplat:
```ts
window.onunhandledrejection = async (rejection) => {
  await bugsplat.post(rejection.reason)
}
```

Throw an exception after the event handler has been added. 
```ts
throw new Error('BugSplat!');
```

You can use bugsplat-js to capture errors that originate inside of try-catch blocks:
```ts
try {
    throw new Error('BugSplat');
} catch(error) {
    await bugsplat.post(error);
}
```

You can also use bugsplat-js to post errors from promise rejections:
```ts
Promise.reject(new Error('BugSplat!')).catch(error => bugsplat.post(error, {}));
```

## ✅ Verification

After posting an error with bugsplat-js, navigate to the [Crashes](https://app.bugsplat.com/v2/crashes?database=Fred&c0=appName&f0=CONTAINS&v0=my-react-crasher) page. You should see a new crash report for the application you just configured. Click the link in the ID column to see details about your crash on the [Crash](https://app.bugsplat.com/v2/crash?database=Fred&id=94338) page:

![Crashes](https://github.com/BugSplat-Git/bugsplat-js/assets/2646053/ae9acf37-5e1e-4436-9513-4543ad9c16d1)
![Crash](https://github.com/BugSplat-Git/bugsplat-js/assets/2646053/8338a4db-891d-4ca6-96f6-c3e8222098ae)

That’s it! Your application is now configured to post crash reports to BugSplat.

## 🧪 Examples

Runnable samples live in [`examples/`](examples). Run each command from the example's own directory (for example `cd examples/my-node-crasher`). Every sample has a "Crash with cause" variant that throws an `Error` whose `cause` is a `SyntaxError` from `JSON.parse`, so you can see the chain in BugSplat as `Caused by:` rows.

- [my-javascript-crasher](examples/my-javascript-crasher) — vanilla browser app importing `bugsplat` from esm.sh. `npm i && npm start`, open [http://localhost:8080](http://localhost:8080) and click **Error**, **Type Error**, **Unhandled Rejection** or **Crash with cause**.
- [my-node-crasher](examples/my-node-crasher) — TypeScript Node.js app using `BugSplatNode` from `bugsplat/node`, run directly by Node 22.18+ with no build step. `npm i && npm start`, or `npm run start:with-cause`; `npm run native` attaches a Node.js diagnostic report.

The Node example depends on `bugsplat@^9.3.0`, the first release with the `bugsplat/node` entry point.

## 🧩 API

In addition to the configuration demonstrated above, there are a few public methods that can be used to customize your BugSplat integration:
```ts
bugsplat.setDefaultAppKey(appKey); // Additional metadata that can be queried via BugSplat's web application
bugsplat.setDefaultUser(user); // The name or id of your user
bugsplat.setDefaultEmail(email); // The email of your user
bugsplat.setDefaultDescription(description); // Additional info about your crash that gets reset after every post
bugsplat.setBeforePost(hook); // Inspect, modify, or cancel a report right before it is sent (see beforePost below)
bugsplat.setDedupeWindow(ms); // How long a posted error is remembered so repeats are skipped; defaults to 60000, 0 posts every error (see Duplicate reports below)
async bugsplat.post(error, options); // Posts an arbitrary Error object to BugSplat
// If the values options.appKey, options.user, options.email, options.description are set the corresponding default values will be overwritten
// Returns a promise that resolves with properties: error (if there was an error posting to BugSplat), response (the response from the BugSplat crash post API), original (the error passed by bugsplat.post), and skipped (true if a beforePost hook cancelled the report)
```

### Error chains

When the error you post has a `cause` (or is an `AggregateError` with `errors`), bugsplat-js walks the chain automatically and posts it as the crash report: the posted error plus up to 100 linked entries, in discovery order (`cause` before `errors[]`, depth-first), in at most 1 MB. Linked errors appear in BugSplat's callstack as `Caused by:` rows followed by their own stacks, with each error's own properties (for example a database driver's `code` or `constraint`) shown as locals. There's nothing to configure.

```ts
try {
    await db.insert(users).values(user);
} catch (error) {
    // The driver error on `error.cause` (SQLSTATE, constraint name, ...) is captured too
    await bugsplat.post(error);
}
```

If you need the chain for your own tooling, `createExceptionChain(error)` returns the same entries `post()` sends.

### beforePost

`setBeforePost` registers a hook that runs right before each `post()` request is sent. The hook receives the report with your defaults and per-call options already merged (`error`, `exceptions`, `appKey`, `user`, `email`, `description`, `attributes`, `attachments`). Return the report, mutated in place or as a new object, to send it. The hook may be async. Pass `null` to remove it.

Use it to redact data before it leaves the app. For example, drizzle-orm's `DrizzleQueryError` message is `Failed query: <sql>\nparams: <values>`, and the params can contain end-user content:

```ts
bugsplat.setBeforePost((report) => {
  const redact = (text) => text.replace(/params: .*/g, 'params: [redacted]');
  report.exceptions = report.exceptions.map((entry) => ({
    ...entry,
    message: redact(entry.message),
    stack: entry.stack && redact(entry.stack),
  }));
  return report;
});
```

Return `null` to drop a report entirely. No request is made and the promise resolves with `skipped: true`:

```ts
bugsplat.setBeforePost((report) => {
  if (report.error.name === 'AbortError') {
    return null;
  }
  return report;
});

const result = await bugsplat.post(error);
if (result.skipped) {
  // Cancelled by the hook. result.error explains why and result.response is null.
}
```

If the hook throws, the error is logged with `console.error` and the report is sent unmodified.

### Duplicate reports

An error thrown in a loop, such as a failing request in a polling hook, is reported once. When `post()` is called with an error whose name, message and top stack frame match one posted in the last 60 seconds, it makes no request, logs nothing, and resolves with `skipped: true`. The check runs before the `beforePost` hook, so a duplicate costs a string comparison. A duplicate posted while the first report is still uploading is skipped too. A report that is not sent, because the `beforePost` hook cancelled it or the upload failed, is forgotten, so the next post of that error is sent. Because a duplicate resolves right away, call `await bugsplat.flush()` before the process exits to wait for uploads still in progress; `BugSplatNode.postAndExit()` does this for you.

```ts
bugsplat.setDedupeWindow(5 * 60 * 1000); // remember errors for 5 minutes
bugsplat.setDedupeWindow(0); // post every error
```

### User Feedback

You can also submit non-crashing user feedback (e.g. bug reports, feature requests) using `postFeedback`. Feedback reports appear in BugSplat with the "User Feedback" crash type, grouped by `title`.

```ts
const response = await bugsplat.postFeedback('Login button does not respond', {
  description: 'Tapping login on iPhone does nothing.',
  user: 'jane@example.com',
  email: 'jane@example.com',
});
```

You can attach files such as screenshots:

```ts
const screenshot = document.querySelector('input[type="file"]').files[0];

await bugsplat.postFeedback('UI rendering issue', {
  description: 'The sidebar overlaps the main content.',
  attachments: [
    { filename: 'screenshot.png', data: screenshot },
  ],
});
```

## 📢 Upgrading

### From bugsplat-node

[bugsplat-node](https://www.npmjs.com/package/bugsplat-node) is deprecated. Its `BugSplatNode` class ships in this package as `bugsplat/node` with the same API, so the upgrade is the import:

```diff
- import { BugSplatNode } from 'bugsplat-node';
+ import { BugSplatNode } from 'bugsplat/node';
```

Remove `bugsplat-node` from your dependencies and require `bugsplat` 9.3.0 or newer. `additionalFilePaths`, `setDefaultAdditionalFilePaths()` and `postAndExit()` behave as before.

### From bugsplat-js 5 or older in Node.js

File attachments and exiting the process from an error handler moved out of the main entry so that it runs in browsers as well as Node.js. Import from `bugsplat/node` to get them back.

## 🧑‍💻 Contributing

BugSplat loves open source software! Please check out our project on [GitHub](https://github.com/BugSplat-Git/bugsplat-js) and send us a pull request.

## 👷 Support

If you have any additional questions, please email or [support](mailto:support@bugsplat.com) team, join us on [Discord](https://discord.gg/K4KjjRV5ve), or reach out via the chat in our web application.

