import { ESLintUtils } from "@typescript-eslint/utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import ts from "typescript";

const createRule = ESLintUtils.RuleCreator(
  (name) => `https://github.com/rubiments/luent/tree/main/plugins/eslint-plugin-mutability#${name}`
);

type MutabilityAnnotation = "mu" | "um";
type BorrowMutability = "mutable" | "nonMutableUnannotated" | "nonMutableUnknown";
type BorrowKind = "object" | "accessor" | "restArray" | "restElement";

type BorrowRecord = {
  mutability: BorrowMutability;
  kind: BorrowKind;
  origin: string;
  reportOriginReference?: boolean;
  propertyAnnotations?: ReadonlyMap<string, MutabilityAnnotation>;
  runtimeMuKeys?: ReadonlySet<string>;
  mutableArrayItems?: boolean;
  mutableContainer?: boolean;
};

type InlineParameterTypeMetadata = {
  propertyAnnotations?: ReadonlyMap<string, MutabilityAnnotation>;
  runtimeMuKeys?: ReadonlySet<string>;
};

type MutationTarget = {
  root: TSESTree.Identifier;
  highlight: TSESTree.Node;
};

const MUTABILITY_COMMENT_RE = /^(mu|um)$/;
const TUPLE_INDEX_MUTABILITY_COMMENT_RE = /^(mu|um):(\d+)$/;
const THIS_MUTABILITY_COMMENT_RE = /\/\*(mu|um):this\*\//g;
const ACCESSED_BRAND_KEY = "~borrowed";
const CONTEXT_KEY_BRAND_KEY = "~context-key";
const UPPER_CASE_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

export const noIllegalMutations = createRule({
  name: "no-illegal-mutations",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow illegal mutation operations and mutating method calls based on mutability annotation."
    },
    schema: [],
    messages: {
      disallowedMutation:
        "Cannot mutate unannotated borrowed object '{{reference}}'.",
      disallowedUnknownMutabilityMutation:
        "Cannot mutate unknown-mutability borrowed object '{{reference}}'.",
      disallowedMutationFromBorrowedSource:
        "Cannot mutate borrowed object from {{sourceMutability}} '{{origin}}'.",
      disallowedMutationFromRestParameters:
        "Cannot mutate unannotated borrowed object from rest parameters '{{origin}}'."
    }
  },
  defaultOptions: [],
  create(context) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;
    const borrowBySymbol = new Map<ts.Symbol, BorrowRecord>();

    const getSymbol = (node: TSESTree.Identifier): ts.Symbol | null => {
      const tsNode = services.esTreeNodeToTSNodeMap.get(node);
      const symbol = checker.getSymbolAtLocation(tsNode);
      return symbol ?? null;
    };

    const getDirectAnnotation = (
      node: TSESTree.Node
    ): MutabilityAnnotation | null => {
      const firstToken = sourceCode.getFirstToken(node);
      const targetStart = firstToken?.range[0] ?? node.range[0];
      const comments = sourceCode.getCommentsBefore(node);
      let selected: MutabilityAnnotation | null = null;
      let selectedEnd = -1;

      for (const comment of comments) {
        if (comment.type !== "Block") {
          continue;
        }

        const match = MUTABILITY_COMMENT_RE.exec(comment.value);
        if (!match) {
          continue;
        }

        const between = sourceCode.text.slice(comment.range[1], targetStart);
        if (between.trim().length > 0) {
          continue;
        }

        if (comment.range[1] > selectedEnd) {
          selected = match[1] as MutabilityAnnotation;
          selectedEnd = comment.range[1];
        }
      }

      return selected;
    };

    const resolveBorrowFromTrackedExpression = (
      expression: TSESTree.Expression
    ): BorrowRecord | null => {
      if (expression.type === "Identifier") {
        const symbol = getSymbol(expression);
        return symbol ? borrowBySymbol.get(symbol) ?? null : null;
      }

      if (
        expression.type === "MemberExpression" &&
        expression.object.type === "Identifier"
      ) {
        const symbol = getSymbol(expression.object);
        const tracked = symbol ? borrowBySymbol.get(symbol) ?? null : null;
        if (!tracked) {
          return null;
        }
        if (tracked.kind === "restArray") {
          return {
            mutability: tracked.mutability,
            kind: "restElement",
            origin: tracked.origin
          };
        }
        return tracked;
      }

      return null;
    };

    const getExpressionCalleeName = (callee: TSESTree.Expression): string | null => {
      if (callee.type === "Identifier") {
        return callee.name;
      }
      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier"
      ) {
        return callee.property.name;
      }
      return null;
    };

    const getCallBoundaryInfo = (
      expression: TSESTree.Expression
    ): BorrowRecord | null => {
      if (
        expression.type !== "CallExpression" &&
        expression.type !== "AwaitExpression"
      ) {
        return null;
      }

      const call =
        expression.type === "AwaitExpression" &&
        expression.argument.type === "CallExpression"
          ? expression.argument
          : expression.type === "CallExpression"
            ? expression
            : null;
      if (!call) {
        return null;
      }

      const calleeName = getExpressionCalleeName(call.callee);
      if (calleeName === "v") {
        return null;
      }

      const callTsNode = services.esTreeNodeToTSNodeMap.get(call as never);
      const callType = checker.getTypeAtLocation(callTsNode);
      if (!containsAccessedBrand(callType, checker)) {
        return null;
      }

      const directBrand = checker.getPropertyOfType(callType, ACCESSED_BRAND_KEY);
      const contextMutability = getContextKeyMutabilityFromCall(call);
      const inheritedRecord = getInheritedBorrowRecordFromCall(call);
      const inheritedMutability = inheritedRecord?.mutability;
      const mutability =
        contextMutability ??
        inheritedMutability ??
        (call.callee.type === "MemberExpression" ? "mutable" : "nonMutableUnannotated");
      const arrayItemsBorrowed = hasBorrowedArrayItems(callType, checker);

      return {
        mutability,
        kind: directBrand ? "object" : "accessor",
        origin: inheritedRecord?.origin ?? calleeName ?? "accessor",
        reportOriginReference:
          inheritedRecord != null &&
          (call.callee.type === "MemberExpression" || !directBrand),
        mutableArrayItems: arrayItemsBorrowed && mutability === "mutable",
        mutableContainer: arrayItemsBorrowed
      };
    };

    const getMutabilityFromAnnotation = (
      annotation: MutabilityAnnotation | null
    ): BorrowMutability =>
      annotation === "mu"
        ? "mutable"
        : annotation === "um"
          ? "nonMutableUnknown"
          : "nonMutableUnannotated";

    const setBorrowRecord = (
      id: TSESTree.Identifier,
      record: BorrowRecord | null,
      annotation: MutabilityAnnotation | null
    ): void => {
      if (!record) {
        return;
      }

      const symbol = getSymbol(id);
      if (!symbol) {
        return;
      }

      const mutability =
        annotation == null ? record.mutability : getMutabilityFromAnnotation(annotation);
      borrowBySymbol.set(symbol, {
        ...record,
        mutability
      });
    };

    const resolveVariableBorrowRecord = (
      init: TSESTree.Expression
    ): BorrowRecord | null => {
      const tracked = resolveBorrowFromTrackedExpression(init);
      if (tracked) {
        return tracked;
      }

      const initCallName =
        init.type === "CallExpression"
          ? getExpressionCalleeName(init.callee)
          : init.type === "AwaitExpression" && init.argument.type === "CallExpression"
            ? getExpressionCalleeName(init.argument.callee)
            : null;
      if (initCallName === "v") {
        return null;
      }

      const callBoundary = getCallBoundaryInfo(init);
      if (callBoundary) {
        return callBoundary;
      }

      const tsNode = services.esTreeNodeToTSNodeMap.get(init as never);
      const type = checker.getTypeAtLocation(tsNode);
      if (containsAccessedBrand(type, checker)) {
        return {
          mutability: "nonMutableUnannotated",
          kind: "object",
          origin: "borrowed"
        };
      }

      return null;
    };

    const getTargetRoot = (
      node: TSESTree.Node
    ): MutationTarget | null => {
      let current: TSESTree.Node = node;

      while (current.type === "TSNonNullExpression") {
        current = current.expression;
      }

      if (current.type === "Identifier") {
        return { root: current, highlight: current };
      }

      if (current.type !== "MemberExpression") {
        return null;
      }

      let cursor: TSESTree.Expression = current;
      let highlight: TSESTree.Node = current;

      while (cursor.type === "MemberExpression") {
        if (containsAccessedBrandAtExpression(cursor, checker, services)) {
          highlight = cursor.object.type === "Identifier" ? cursor : highlight;
        }
        cursor = cursor.object;
        while (cursor.type === "TSNonNullExpression") {
          cursor = cursor.expression;
        }
      }

      if (cursor.type !== "Identifier") {
        return null;
      }

      return { root: cursor, highlight };
    };

    const reportMutation = (
      target: MutationTarget,
      operation: "assignmentLike" | "mutatingCall",
      mutatedNode: TSESTree.Node
    ): void => {
      const rootSymbol = getSymbol(target.root);
      if (!rootSymbol) {
        return;
      }
      const record =
        borrowBySymbol.get(rootSymbol) ??
        resolveBorrowRecordFromDeclaration(target.root, rootSymbol);
      if (!record || record.mutability === "mutable") {
        return;
      }
      if (
        record.mutableContainer &&
        canMutateBorrowedContainer(mutatedNode, target.root.name, operation)
      ) {
        return;
      }
      if (record.mutableArrayItems && canMutateTupleArrayItem(target, target.root.name, operation)) {
        return;
      }
      if (record.kind === "restArray" && isDirectRestArrayMutation(target, target.root.name)) {
        return;
      }

      const reference =
        record.reportOriginReference && record.origin
          ? record.origin
          : record.kind === "accessor"
            ? sourceCode.getText(target.highlight)
            : target.root.name;
      const isFromRestParameters =
        record.kind === "restElement" ||
        (record.kind === "restArray" && !isDirectRestArrayMutation(target, target.root.name));

      const sourceMutability =
        record.mutability === "nonMutableUnknown" ? "unknown-mutability" : "unannotated";
      const reportNode = getMutatedObjectNode(mutatedNode, target);

      context.report({
        node: reportNode,
        messageId:
          isFromRestParameters
            ? "disallowedMutationFromRestParameters"
            : record.reportOriginReference
              ? "disallowedMutationFromBorrowedSource"
            : record.mutability === "nonMutableUnknown"
              ? "disallowedUnknownMutabilityMutation"
              : "disallowedMutation",
        data: {
          reference,
          origin: record.origin,
          sourceMutability
        }
      });
    };

    const resolveBorrowRecordFromDeclaration = (
      id: TSESTree.Identifier,
      symbol: ts.Symbol
    ): BorrowRecord | null => {
      const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
      if (!declaration) {
        return null;
      }

      if (ts.isParameter(declaration)) {
        if (declaration.name && ts.isIdentifier(declaration.name)) {
          const annotation = getParameterDeclarationAnnotation(
            declaration,
            services,
            sourceCode
          );
          if (declaration.initializer) {
            const estInitializer = services.tsNodeToESTreeNodeMap.get(
              declaration.initializer as never
            );
            if (estInitializer) {
              const record = resolveVariableBorrowRecord(estInitializer as TSESTree.Expression);
              if (record) {
                const mutability =
                  annotation == null ? record.mutability : getMutabilityFromAnnotation(annotation);
                const merged = { ...record, mutability };
                borrowBySymbol.set(symbol, merged);
                return merged;
              }
            }
          }

          const inferred: BorrowRecord = {
            mutability: getMutabilityFromAnnotation(annotation),
            kind: declaration.dotDotDotToken ? "restArray" : "object",
            origin: declaration.name.text
          };
          borrowBySymbol.set(symbol, inferred);
          return inferred;
        }
      }

      if (ts.isImportSpecifier(declaration) || ts.isImportClause(declaration) || ts.isNamespaceImport(declaration)) {
        const inferred: BorrowRecord = {
          mutability: "nonMutableUnannotated",
          kind: "object",
          origin: id.name
        };
        borrowBySymbol.set(symbol, inferred);
        return inferred;
      }

      return null;
    };

    const getParameterExpectation = (signature: ts.Signature, index: number): MutabilityAnnotation | null => {
      const parameter = signature.getParameters()[index];
      if (!parameter) {
        return null;
      }

      const declaration = parameter.valueDeclaration ?? parameter.declarations?.[0];
      if (!declaration || !ts.isParameter(declaration)) {
        return null;
      }

      return getParameterDeclarationAnnotation(declaration, services, sourceCode);
    };

    const isMutatingMethodCall = (node: TSESTree.CallExpression): boolean => {
      if (node.callee.type !== "MemberExpression") {
        return false;
      }

      const tsNode = services.esTreeNodeToTSNodeMap.get(node as never);
      const signature = checker.getResolvedSignature(tsNode);
      if (!signature) {
        return false;
      }

      return getThisExpectation(signature, services, sourceCode) === "mu";
    };

    const registerBindingIdentifier = (
      target: TSESTree.Identifier,
      baseRecord: BorrowRecord,
      annotation: MutabilityAnnotation | null
    ): void => {
      const tsNode = services.esTreeNodeToTSNodeMap.get(target as never);
      const type = checker.getTypeAtLocation(tsNode);
      if (!isObjectLikeType(type, checker)) {
        return;
      }
      setBorrowRecord(target, baseRecord, annotation);
    };

    const registerFunctionParameters = (
      params: TSESTree.Parameter[]
    ): void => {
      for (const parameter of params) {
        if (
          parameter.type === "ObjectPattern" ||
          (parameter.type === "AssignmentPattern" &&
            parameter.left.type === "ObjectPattern")
        ) {
          const pattern =
            parameter.type === "ObjectPattern" ? parameter : parameter.left;
            const paramMetadata = getParameterInlineTypeMetadata(parameter, services);
          registerObjectPatternBindings(pattern, {
            mutability: "nonMutableUnannotated",
            kind: "object",
              origin: "parameter",
              propertyAnnotations: paramMetadata?.propertyAnnotations,
              runtimeMuKeys: paramMetadata?.runtimeMuKeys
          });
          continue;
        }

        if (
          parameter.type === "ArrayPattern" ||
          (parameter.type === "AssignmentPattern" &&
            parameter.left.type === "ArrayPattern")
        ) {
          const pattern =
            parameter.type === "ArrayPattern" ? parameter : parameter.left;
          const tsParameter = services.esTreeNodeToTSNodeMap.get(parameter as never);
          const tupleMutabilityByIndex =
            getInlineTupleElementMutabilityFromTsNode(tsParameter);
          let elementIndex = 0;
          for (const element of pattern.elements) {
            if (!element || element.type !== "Identifier") {
              elementIndex += 1;
              continue;
            }
            const tupleMutability = tupleMutabilityByIndex?.get(elementIndex);
            registerBindingIdentifier(
              element,
              {
                mutability:
                  tupleMutability?.container === "mu"
                    ? "mutable"
                    : tupleMutability?.container === "um"
                      ? "nonMutableUnknown"
                      : "nonMutableUnannotated",
                kind: "object",
                origin: element.name,
                mutableArrayItems: tupleMutability?.item === "mu"
              },
              getDirectAnnotation(element)
            );
            elementIndex += 1;
          }
          continue;
        }

        let target: TSESTree.Node | null = null;
        if (parameter.type === "Identifier") {
          target = parameter;
        } else if (
          parameter.type === "RestElement" &&
          parameter.argument.type === "Identifier"
        ) {
          target = parameter.argument;
        } else if (
          parameter.type === "AssignmentPattern" &&
          parameter.left.type === "Identifier"
        ) {
          target = parameter.left;
        }

        if (!target || target.type !== "Identifier") {
          continue;
        }
        const annotation =
          getParameterAnnotationForRegistration(parameter, target) ??
          getDirectAnnotation(target);
        const isRestArrayParameter = parameter.type === "RestElement";
        const tsParameter = services.esTreeNodeToTSNodeMap.get(parameter as never);
        const inlineTypeMetadata = getParameterInlineTypeMetadataFromTsNode(tsParameter);
        const defaultRecord: BorrowRecord = {
          mutability: "nonMutableUnannotated",
          kind: isRestArrayParameter ? "restArray" : "object",
          origin: target.name,
          propertyAnnotations: inlineTypeMetadata?.propertyAnnotations,
          runtimeMuKeys: inlineTypeMetadata?.runtimeMuKeys
        };
        const fromDefaultValue =
          parameter.type === "AssignmentPattern"
            ? resolveVariableBorrowRecord(parameter.right)
            : null;
        const baseRecord = fromDefaultValue ?? defaultRecord;
        registerBindingIdentifier(target, baseRecord, annotation);
      }
    };

    const getContextKeyMutabilityFromCall = (
      call: TSESTree.CallExpression
    ): BorrowMutability | null => {
      const firstArgument = call.arguments[0];
      if (!firstArgument || firstArgument.type === "SpreadElement") {
        return null;
      }

      if (
        firstArgument.type === "CallExpression" &&
        firstArgument.callee.type === "Identifier" &&
        firstArgument.callee.name === "MU"
      ) {
        const keyArg = firstArgument.arguments[0];
        if (!keyArg || keyArg.type === "SpreadElement") {
          return null;
        }
        return isInlineContextKeyExpression(keyArg) ? "mutable" : null;
      }

      return isInlineContextKeyExpression(firstArgument)
        ? "nonMutableUnannotated"
        : null;
    };

    const isInlineContextKeyExpression = (
      node: TSESTree.Expression
    ): boolean => {
      if (!hasContextKeyBrand(node, checker, services)) {
        return false;
      }
      return isCapitalizedContextKeyNode(node);
    };

    const getInheritedBorrowRecordFromCall = (
      call: TSESTree.CallExpression
    ): BorrowRecord | null => {
      if (call.callee.type === "Identifier") {
        const symbol = getSymbol(call.callee);
        const record = symbol ? borrowBySymbol.get(symbol) ?? null : null;
        return record;
      }

      if (call.callee.type === "MemberExpression") {
        const root = getExpressionRootIdentifier(call.callee.object);
        if (!root) {
          return null;
        }
        const symbol = getSymbol(root);
        const record = symbol ? borrowBySymbol.get(symbol) ?? null : null;
        return record;
      }

      return null;
    };

    const deriveBorrowRecord = (
      propertyKey: string | null,
      propertyType: ts.Type,
      baseRecord: BorrowRecord | null,
      fallbackOrigin: string
    ): BorrowRecord | null => {
      if (baseRecord && isObjectLikeType(propertyType, checker)) {
        const isAnnotatedPack = (baseRecord.propertyAnnotations?.size ?? 0) > 0;
        const inheritsRuntimeMu =
          propertyKey != null && baseRecord.runtimeMuKeys?.has(propertyKey);
        return {
          ...baseRecord,
          mutability: inheritsRuntimeMu ? "mutable" : baseRecord.mutability,
          reportOriginReference:
            baseRecord.origin !== "parameter" && !isAnnotatedPack,
          propertyAnnotations: undefined,
          runtimeMuKeys: undefined
        };
      }
      if (containsAccessedBrand(propertyType, checker)) {
        return {
          mutability: "nonMutableUnannotated",
          kind: baseRecord?.kind ?? "object",
          origin: baseRecord?.origin ?? fallbackOrigin
        };
      }
      return null;
    };

    const registerObjectPatternBindings = (
      pattern: TSESTree.ObjectPattern,
      baseRecord: BorrowRecord | null
    ): void => {
      for (const property of pattern.properties) {
        if (property.type === "RestElement") {
          if (property.argument.type === "Identifier") {
            setBorrowRecord(property.argument, baseRecord, getDirectAnnotation(property.argument));
          } else if (property.argument.type === "ObjectPattern") {
            registerObjectPatternBindings(property.argument, baseRecord);
          }
          continue;
        }
        if (property.type !== "Property") {
          continue;
        }

        const key = getObjectPropertyName(property);
        const annotation =
          getDirectAnnotation(property.key) ??
          (property.value.type === "Identifier" ? getDirectAnnotation(property.value) : null) ??
          (baseRecord && key ? baseRecord.propertyAnnotations?.get(key) ?? null : null);

        const tsNode = services.esTreeNodeToTSNodeMap.get(property.value as never);
        const propertyType = checker.getTypeAtLocation(tsNode);
        const derivedRecord = deriveBorrowRecord(
          key,
          propertyType,
          baseRecord,
          property.value.type === "Identifier" ? property.value.name : key ?? "borrowed"
        );

        if (property.value.type === "Identifier") {
          setBorrowRecord(property.value, derivedRecord, annotation);
          continue;
        }

        if (property.value.type === "ObjectPattern") {
          registerObjectPatternBindings(property.value, derivedRecord);
          continue;
        }

        if (property.value.type === "AssignmentPattern") {
          if (property.value.left.type === "Identifier") {
            setBorrowRecord(property.value.left, derivedRecord, annotation);
          } else if (property.value.left.type === "ObjectPattern") {
            registerObjectPatternBindings(property.value.left, derivedRecord);
          }
        }
      }
    };

    const getParameterAnnotationForRegistration = (
      parameter: TSESTree.Parameter,
      target: TSESTree.Identifier
    ): MutabilityAnnotation | null => {
      const direct = getDirectAnnotation(target);
      if (direct) {
        return direct;
      }
      if (parameter.type !== "RestElement") {
        return null;
      }

      const tsNode = services.esTreeNodeToTSNodeMap.get(parameter as never);
      if (!ts.isParameter(tsNode) || !tsNode.type || !ts.isArrayTypeNode(tsNode.type)) {
        return null;
      }

      return (
        getTsNodeDirectPrefixAnnotation(tsNode.type.elementType, tsNode.getSourceFile()) ??
        getAnnotationFromArrayElementText(tsNode.type.elementType, tsNode.getSourceFile())
      );
    };

    return {
      FunctionDeclaration(node) {
        registerFunctionParameters(node.params);
      },
      FunctionExpression(node) {
        registerFunctionParameters(node.params);
      },
      ArrowFunctionExpression(node) {
        registerFunctionParameters(node.params);
      },
      ImportSpecifier(node) {
        const local = node.local;
        const annotation = getDirectAnnotation(local);
        setBorrowRecord(
          local,
          {
            mutability: "nonMutableUnannotated",
            kind: "object",
            origin: local.name
          },
          annotation
        );
      },
      ImportDefaultSpecifier(node) {
        const local = node.local;
        const annotation = getDirectAnnotation(local);
        setBorrowRecord(
          local,
          {
            mutability: "nonMutableUnannotated",
            kind: "object",
            origin: local.name
          },
          annotation
        );
      },
      ImportNamespaceSpecifier(node) {
        const local = node.local;
        const annotation = getDirectAnnotation(local);
        setBorrowRecord(
          local,
          {
            mutability: "nonMutableUnannotated",
            kind: "object",
            origin: local.name
          },
          annotation
        );
      },
      VariableDeclarator(node) {
        if (!node.init) {
          return;
        }
        if (node.id.type === "Identifier") {
          const record = resolveVariableBorrowRecord(node.init);
          const annotation = getDirectAnnotation(node.id);
          setBorrowRecord(node.id, record, annotation);
          return;
        }

        if (node.id.type !== "ObjectPattern") {
          return;
        }

        const baseRecord = resolveVariableBorrowRecord(node.init);
        const inlineTypeMetadata =
          node.init.type === "Identifier"
            ? getInlineParameterTypeMetadataForIdentifier(
                node.init,
                checker,
                services
              )
            : undefined;
        const withTypeLiteralAnnotations =
          inlineTypeMetadata && baseRecord
            ? {
                ...baseRecord,
                propertyAnnotations: inlineTypeMetadata.propertyAnnotations,
                runtimeMuKeys: inlineTypeMetadata.runtimeMuKeys
              }
            : baseRecord;
        registerObjectPatternBindings(node.id, withTypeLiteralAnnotations);
      },
      ForOfStatement(node) {
        if (node.right.type !== "Identifier") {
          return;
        }
        const rightSymbol = getSymbol(node.right);
        const rightRecord = rightSymbol ? borrowBySymbol.get(rightSymbol) ?? null : null;
        if (!rightRecord || rightRecord.kind !== "restArray") {
          return;
        }

        let leftIdentifier: TSESTree.Identifier | null = null;
        if (node.left.type === "Identifier") {
          leftIdentifier = node.left;
        } else if (
          node.left.type === "VariableDeclaration" &&
          node.left.declarations[0]?.id.type === "Identifier"
        ) {
          leftIdentifier = node.left.declarations[0].id;
        }
        if (!leftIdentifier) {
          return;
        }

        const annotation = getDirectAnnotation(leftIdentifier);
        setBorrowRecord(
          leftIdentifier,
          {
            mutability: rightRecord.mutability,
            kind: "restElement",
            origin: rightRecord.origin
          },
          annotation
        );
      },
      AssignmentExpression(node) {
        const target = getTargetRoot(node.left);
        if (!target) {
          return;
        }
        reportMutation(target, "assignmentLike", node.left);
      },
      UpdateExpression(node) {
        const target = getTargetRoot(node.argument);
        if (!target) {
          return;
        }
        reportMutation(target, "assignmentLike", node.argument);
      },
      CallExpression(node) {
        if (isMutatingMethodCall(node)) {
          const receiver = getTargetRoot(node.callee.type === "MemberExpression" ? node.callee.object : node.callee);
          if (receiver) {
            reportMutation(
              receiver,
              "mutatingCall",
              node.callee.type === "MemberExpression" ? node.callee.object : node.callee
            );
          }
        }

        const tsNode = services.esTreeNodeToTSNodeMap.get(node as never);
        const signature = checker.getResolvedSignature(tsNode);
        if (!signature) {
          return;
        }

        for (let i = 0; i < node.arguments.length; i += 1) {
          const argument = node.arguments[i];
          if (argument.type === "SpreadElement") {
            continue;
          }
          if (getParameterExpectation(signature, i) !== "mu") {
            continue;
          }

          const target = getTargetRoot(argument);
          if (!target) {
            continue;
          }
          reportMutation(target, "mutatingCall", argument);
        }
      }
    };
  }
});

function getParameterDeclarationAnnotation(
  declaration: ts.ParameterDeclaration,
  services: ESLintUtils.ParserServices,
  sourceCode: Readonly<TSESLint.SourceCode>
): MutabilityAnnotation | null {
  const estreeNode = services.tsNodeToESTreeNodeMap.get(declaration.name);
  if (!estreeNode) {
    return getTsNodeDirectPrefixAnnotation(declaration.name, declaration.getSourceFile());
  }

  const firstToken = sourceCode.getFirstToken(estreeNode);
  const targetStart = firstToken?.range[0] ?? estreeNode.range[0];
  const comments = sourceCode.getCommentsBefore(estreeNode);
  let best: MutabilityAnnotation | null = null;
  let bestEnd = -1;

  for (const comment of comments) {
    if (comment.type !== "Block") {
      continue;
    }
    const match = MUTABILITY_COMMENT_RE.exec(comment.value);
    if (!match) {
      continue;
    }
    const between = sourceCode.text.slice(comment.range[1], targetStart);
    if (between.trim().length > 0) {
      continue;
    }
    if (comment.range[1] > bestEnd) {
      best = match[1] as MutabilityAnnotation;
      bestEnd = comment.range[1];
    }
  }

  return best ?? getTsNodeDirectPrefixAnnotation(declaration.name, declaration.getSourceFile());
}

function getThisExpectation(
  signature: ts.Signature,
  services: ESLintUtils.ParserServices,
  sourceCode: Readonly<TSESLint.SourceCode>
): MutabilityAnnotation | null {
  const thisParameter = signature.thisParameter;
  if (thisParameter) {
    const declaration = thisParameter.valueDeclaration ?? thisParameter.declarations?.[0];
    if (declaration && ts.isParameter(declaration)) {
      return getParameterDeclarationAnnotation(declaration, services, sourceCode);
    }
  }

  const declaration = signature.getDeclaration();
  if (!declaration) {
    return null;
  }

  const sourceFile = declaration.getSourceFile();
  let headerEnd = declaration.end;
  if (declaration.parameters.length > 0) {
    headerEnd = declaration.parameters[0].getStart(sourceFile);
  } else if ("body" in declaration && declaration.body) {
    headerEnd = declaration.body.getStart(sourceFile);
  }
  const header = sourceFile.text.slice(declaration.getStart(sourceFile), headerEnd);

  let match: RegExpExecArray | null = null;
  let last: MutabilityAnnotation | null = null;
  while (true) {
    match = THIS_MUTABILITY_COMMENT_RE.exec(header);
    if (!match) {
      break;
    }
    last = match[1] as MutabilityAnnotation;
  }
  THIS_MUTABILITY_COMMENT_RE.lastIndex = 0;

  return last;
}

function containsAccessedBrand(type: ts.Type, checker: ts.TypeChecker): boolean {
  return containsAccessedBrandInternal(type, checker, new Set<number>());
}

function containsAccessedBrandInternal(
  type: ts.Type,
  checker: ts.TypeChecker,
  seen: Set<number>
): boolean {
  if (seen.has(type.id)) {
    return false;
  }
  seen.add(type.id);

  const brand = checker.getPropertyOfType(type, ACCESSED_BRAND_KEY);
  if (brand) {
    return true;
  }

  if ("types" in type && Array.isArray(type.types)) {
    for (const subtype of type.types) {
      if (containsAccessedBrandInternal(subtype, checker, seen)) {
        return true;
      }
    }
  }

  for (const property of checker.getPropertiesOfType(type)) {
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (!declaration) {
      continue;
    }
    const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration);
    if (containsAccessedBrandInternal(propertyType, checker, seen)) {
      return true;
    }
  }

  const numberIndexType = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
  if (numberIndexType && containsAccessedBrandInternal(numberIndexType, checker, seen)) {
    return true;
  }
  const stringIndexType = checker.getIndexTypeOfType(type, ts.IndexKind.String);
  if (stringIndexType && containsAccessedBrandInternal(stringIndexType, checker, seen)) {
    return true;
  }

  return false;
}

function containsAccessedBrandAtExpression(
  expression: TSESTree.Expression,
  checker: ts.TypeChecker,
  services: ESLintUtils.ParserServices
): boolean {
  const tsNode = services.esTreeNodeToTSNodeMap.get(expression as never);
  const type = checker.getTypeAtLocation(tsNode);
  return containsAccessedBrand(type, checker);
}

function hasContextKeyBrand(
  expression: TSESTree.Expression,
  checker: ts.TypeChecker,
  services: ESLintUtils.ParserServices
): boolean {
  const tsNode = services.esTreeNodeToTSNodeMap.get(expression as never);
  const type = checker.getTypeAtLocation(tsNode);
  return hasContextKeyBrandInType(type, checker, new Set<number>());
}

function hasContextKeyBrandInType(
  type: ts.Type,
  checker: ts.TypeChecker,
  seen: Set<number>
): boolean {
  if (seen.has(type.id)) {
    return false;
  }
  seen.add(type.id);

  if (checker.getPropertyOfType(type, CONTEXT_KEY_BRAND_KEY)) {
    return true;
  }

  if ("types" in type && Array.isArray(type.types)) {
    return type.types.some((part) => hasContextKeyBrandInType(part, checker, seen));
  }

  return false;
}

function isCapitalizedContextKeyNode(node: TSESTree.Expression): boolean {
  if (node.type === "Identifier") {
    return UPPER_CASE_NAME_RE.test(node.name);
  }
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
  ) {
    return UPPER_CASE_NAME_RE.test(node.property.name);
  }
  return false;
}

function getTsNodeDirectPrefixAnnotation(
  node: ts.Node,
  sourceFile: ts.SourceFile
): MutabilityAnnotation | null {
  const ranges = ts.getLeadingCommentRanges(sourceFile.text, node.pos) ?? [];
  let best: MutabilityAnnotation | null = null;
  let bestEnd = -1;
  const targetStart = node.getStart(sourceFile);

  for (const range of ranges) {
    if (range.kind !== ts.SyntaxKind.MultiLineCommentTrivia) {
      continue;
    }
    const value = sourceFile.text.slice(range.pos + 2, range.end - 2).trim();
    const match = MUTABILITY_COMMENT_RE.exec(value);
    if (!match) {
      continue;
    }
    const between = sourceFile.text.slice(range.end, targetStart);
    if (between.trim().length > 0) {
      continue;
    }
    if (range.end > bestEnd) {
      best = match[1] as MutabilityAnnotation;
      bestEnd = range.end;
    }
  }

  return best;
}

function getAnnotationFromArrayElementText(
  node: ts.TypeNode,
  sourceFile: ts.SourceFile
): MutabilityAnnotation | null {
  const text = node.getFullText(sourceFile);
  const match = /^\s*\/\*(mu|um)\*\//.exec(text);
  return (match?.[1] as MutabilityAnnotation | undefined) ?? null;
}

function getTypeLiteralPropertyAnnotations(
  typeLiteral: ts.TypeLiteralNode,
  sourceFile: ts.SourceFile
): ReadonlyMap<string, MutabilityAnnotation> {
  const annotations = new Map<string, MutabilityAnnotation>();
  for (const member of typeLiteral.members) {
    if (!ts.isPropertySignature(member) || !member.name) {
      continue;
    }

    const key = getTsPropertyKey(member.name);
    if (!key) {
      continue;
    }

    const annotation =
      getTsNodeDirectPrefixAnnotation(member.name, sourceFile) ??
      getTsNodeDirectPrefixAnnotation(member, sourceFile) ??
      getAnnotationFromLeadingText(member.getFullText(sourceFile));
    if (!annotation) {
      continue;
    }
    annotations.set(key, annotation);
  }

  return annotations;
}

function getAnnotationFromLeadingText(text: string): MutabilityAnnotation | null {
  const match = /^\s*\/\*(mu|um)\*\//.exec(text);
  return (match?.[1] as MutabilityAnnotation | undefined) ?? null;
}

type TupleElementMutability = {
  container?: MutabilityAnnotation;
  item?: MutabilityAnnotation;
};

function getInlineParameterTypeMetadataForIdentifier(
  identifier: TSESTree.Identifier,
  checker: ts.TypeChecker,
  services: ESLintUtils.ParserServices
): InlineParameterTypeMetadata | undefined {
  const tsNode = services.esTreeNodeToTSNodeMap.get(identifier as never);
  const symbol = checker.getSymbolAtLocation(tsNode);
  const declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  return getParameterInlineTypeMetadataFromTsNode(declaration);
}

function getParameterInlineTypeMetadata(
  parameter: TSESTree.Parameter,
  services: ESLintUtils.ParserServices
): InlineParameterTypeMetadata | undefined {
  const tsNode = services.esTreeNodeToTSNodeMap.get(parameter as never);
  return getParameterInlineTypeMetadataFromTsNode(tsNode);
}

function getParameterInlineTypeMetadataFromTsNode(
  node: ts.Node | undefined
): InlineParameterTypeMetadata | undefined {
  const declaration =
    node && ts.isParameter(node)
      ? node
      : node?.parent && ts.isParameter(node.parent)
        ? node.parent
        : undefined;
  if (!declaration || !ts.isParameter(declaration) || !declaration.type) {
    return undefined;
  }
  return getInlineParameterTypeMetadataFromTypeNode(
    declaration.type,
    declaration.getSourceFile()
  );
}

function getInlineParameterTypeMetadataFromTypeNode(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile
): InlineParameterTypeMetadata | undefined {
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return getInlineParameterTypeMetadataFromTypeNode(typeNode.type, sourceFile);
  }

  if (ts.isIntersectionTypeNode(typeNode) || ts.isUnionTypeNode(typeNode)) {
    let mergedPropertyAnnotations: Map<string, MutabilityAnnotation> | undefined;
    let mergedRuntimeMuKeys: Set<string> | undefined;

    for (const part of typeNode.types) {
      const partMeta = getInlineParameterTypeMetadataFromTypeNode(part, sourceFile);
      if (!partMeta) {
        continue;
      }
      if (partMeta.propertyAnnotations && partMeta.propertyAnnotations.size > 0) {
        mergedPropertyAnnotations ??= new Map<string, MutabilityAnnotation>();
        for (const [key, value] of partMeta.propertyAnnotations) {
          mergedPropertyAnnotations.set(key, value);
        }
      }
      if (partMeta.runtimeMuKeys && partMeta.runtimeMuKeys.size > 0) {
        mergedRuntimeMuKeys ??= new Set<string>();
        for (const key of partMeta.runtimeMuKeys) {
          mergedRuntimeMuKeys.add(key);
        }
      }
    }

    if (!mergedPropertyAnnotations && !mergedRuntimeMuKeys) {
      return undefined;
    }
    return {
      propertyAnnotations: mergedPropertyAnnotations,
      runtimeMuKeys: mergedRuntimeMuKeys
    };
  }

  if (ts.isTypeLiteralNode(typeNode)) {
    return {
      propertyAnnotations: getTypeLiteralPropertyAnnotations(typeNode, sourceFile),
      runtimeMuKeys: getTypeLiteralRuntimeMuKeys(typeNode)
    };
  }

  if (
    ts.isTypeReferenceNode(typeNode) &&
    ts.isIdentifier(typeNode.typeName) &&
    typeNode.typeName.text === "mu"
  ) {
    return {
      runtimeMuKeys: new Set(["mu"])
    };
  }

  return undefined;
}

function getInlineTupleElementMutability(
  parameter: ts.ParameterDeclaration
): ReadonlyMap<number, TupleElementMutability> | undefined {
  if (!parameter.type) {
    return undefined;
  }
  const tuple = getInlineTupleType(parameter.type);
  if (!tuple) {
    return undefined;
  }

  const sourceFile = parameter.getSourceFile();
  const result = new Map<number, TupleElementMutability>();
  for (let i = 0; i < tuple.elements.length; i += 1) {
    const tupleElement = tuple.elements[i];
    const elementAnnotation =
      getTsNodeDirectPrefixAnnotation(tupleElement, sourceFile) ??
      getAnnotationFromArrayElementText(tupleElement, sourceFile);
    const tupleIndexAnnotation = getTupleIndexMutabilityFromLeadingText(
      tupleElement.getFullText(sourceFile)
    );
    const entry: TupleElementMutability = {};

    if (tupleIndexAnnotation && tupleIndexAnnotation.index === i) {
      entry.container = tupleIndexAnnotation.annotation;
    } else if (elementAnnotation && ts.isArrayTypeNode(tupleElement)) {
      entry.item = elementAnnotation;
    }

    if (entry.container || entry.item) {
      result.set(i, entry);
    }
  }

  return result;
}

function getInlineTupleElementMutabilityFromTsNode(
  node: ts.Node | undefined
): ReadonlyMap<number, TupleElementMutability> | undefined {
  const declaration =
    node && ts.isParameter(node)
      ? node
      : node?.parent && ts.isParameter(node.parent)
        ? node.parent
        : undefined;
  if (!declaration) {
    return undefined;
  }
  return getInlineTupleElementMutability(declaration);
}

function getInlineTupleType(typeNode: ts.TypeNode): ts.TupleTypeNode | undefined {
  if (ts.isTupleTypeNode(typeNode)) {
    return typeNode;
  }
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return getInlineTupleType(typeNode.type);
  }
  return undefined;
}

function getTupleIndexMutabilityFromLeadingText(
  text: string
): { annotation: MutabilityAnnotation; index: number } | null {
  const match = /^\s*\/\*(mu|um):(\d+)\*\//.exec(text);
  if (!match) {
    return null;
  }
  const commentText = `${match[1]}:${match[2]}`;
  if (!TUPLE_INDEX_MUTABILITY_COMMENT_RE.test(commentText)) {
    return null;
  }
  return {
    annotation: match[1] as MutabilityAnnotation,
    index: Number.parseInt(match[2], 10)
  };
}

function canMutateTupleArrayItem(
  target: MutationTarget,
  rootName: string,
  operation: "assignmentLike" | "mutatingCall"
): boolean {
  if (target.highlight.type !== "MemberExpression") {
    return false;
  }

  const depth = getMemberAccessDepth(target.highlight, rootName);
  if (operation === "mutatingCall") {
    return depth >= 1;
  }
  return depth > 1;
}

function canMutateBorrowedContainer(
  mutatedNode: TSESTree.Node,
  rootName: string,
  operation: "assignmentLike" | "mutatingCall"
): boolean {
  const depth = getNodeAccessDepth(mutatedNode, rootName);
  if (depth == null) {
    return false;
  }
  if (operation === "assignmentLike") {
    return depth === 1;
  }
  return depth <= 1;
}

function getExpressionRootIdentifier(
  expression: TSESTree.Expression
): TSESTree.Identifier | null {
  let cursor: TSESTree.Expression = expression;
  while (cursor.type === "TSNonNullExpression") {
    cursor = cursor.expression;
  }
  while (cursor.type === "MemberExpression") {
    cursor = cursor.object;
    while (cursor.type === "TSNonNullExpression") {
      cursor = cursor.expression;
    }
  }
  return cursor.type === "Identifier" ? cursor : null;
}

function getNodeAccessDepth(node: TSESTree.Node, rootName: string): number | null {
  if (node.type === "TSNonNullExpression") {
    return getNodeAccessDepth(node.expression, rootName);
  }
  if (node.type === "Identifier") {
    return node.name === rootName ? 0 : null;
  }
  if (node.type !== "MemberExpression") {
    return null;
  }
  return getMemberAccessDepth(node, rootName);
}

function getMutatedObjectNode(
  mutatedNode: TSESTree.Node,
  target: MutationTarget
): TSESTree.Node {
  let current = mutatedNode;
  while (current.type === "TSNonNullExpression") {
    current = current.expression;
  }
  if (current.type === "MemberExpression") {
    return current.object;
  }
  return target.root;
}

function hasBorrowedArrayItems(type: ts.Type, checker: ts.TypeChecker): boolean {
  const numberIndexType = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
  return !!numberIndexType && containsAccessedBrand(numberIndexType, checker);
}

function getTypeLiteralRuntimeMuKeys(typeLiteral: ts.TypeLiteralNode): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const member of typeLiteral.members) {
    if (!ts.isPropertySignature(member) || !member.name) {
      continue;
    }
    const key = getTsPropertyKey(member.name);
    if (key === "mu") {
      keys.add(key);
    }
  }
  return keys;
}

function getTsPropertyKey(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name)) {
    return name.text;
  }
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function getObjectPropertyName(property: TSESTree.Property): string | null {
  if (property.computed) {
    if (property.key.type === "Literal") {
      return typeof property.key.value === "string" || typeof property.key.value === "number"
        ? String(property.key.value)
        : null;
    }
    return null;
  }
  if (property.key.type === "Identifier") {
    return property.key.name;
  }
  if (property.key.type === "Literal") {
    return typeof property.key.value === "string" || typeof property.key.value === "number"
      ? String(property.key.value)
      : null;
  }
  return null;
}

function isObjectLikeType(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (type.isUnion()) {
    return type.types.some((part) => isObjectLikeType(part, checker));
  }
  if (type.flags & ts.TypeFlags.Null) {
    return false;
  }
  if (type.flags & ts.TypeFlags.Undefined) {
    return false;
  }
  if (type.flags & ts.TypeFlags.Void) {
    return false;
  }
  if (type.flags & ts.TypeFlags.StringLike) {
    return false;
  }
  if (type.flags & ts.TypeFlags.NumberLike) {
    return false;
  }
  if (type.flags & ts.TypeFlags.BooleanLike) {
    return false;
  }
  if (type.flags & ts.TypeFlags.BigIntLike) {
    return false;
  }
  if (type.flags & ts.TypeFlags.ESSymbolLike) {
    return false;
  }

  if (type.flags & ts.TypeFlags.Any) {
    return true;
  }
  if (type.flags & ts.TypeFlags.Unknown) {
    return true;
  }
  if (type.flags & ts.TypeFlags.TypeParameter) {
    return true;
  }

  const apparent = checker.getApparentType(type);
  return (apparent.flags & ts.TypeFlags.Object) !== 0;
}

function isDirectRestArrayMutation(
  target: MutationTarget,
  rootName: string
): boolean {
  if (target.highlight.type !== "MemberExpression") {
    return false;
  }

  return getMemberAccessDepth(target.highlight, rootName) <= 1;
}

function getMemberAccessDepth(
  node: TSESTree.MemberExpression,
  rootName: string
): number {
  let depth = 1;
  let cursor: TSESTree.Expression = node.object;

  while (cursor.type === "TSNonNullExpression") {
    cursor = cursor.expression;
  }

  while (cursor.type === "MemberExpression") {
    depth += 1;
    cursor = cursor.object;
    while (cursor.type === "TSNonNullExpression") {
      cursor = cursor.expression;
    }
  }

  return cursor.type === "Identifier" && cursor.name === rootName ? depth : Number.MAX_SAFE_INTEGER;
}

