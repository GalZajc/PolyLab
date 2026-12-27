(* ::Package:: *)

(* wolfram -script WatchNotebook.wl notebook.nb
   Waits until the notebook is saved, evaluates its input cells and prints the last value for PolyLab. *)

(* The notebook has Global` for itself. *)
Begin["PolyLab`"];

$pause = 0.3;             (* seconds between looks at the file *)
$longest = 2*3600;        (* the kernel ends by itself after this many seconds *)
$simplifyTime = 5;

(* The cells hold boxes, several expressions in one cell are separated by line breaks. *)
cellBoxes[Notebook[cells_, ___]] := Cases[cells, Cell[BoxData[boxes_], "Input" | "Code", ___] :> boxes, Infinity];
expressions[boxes_List] := Join @@ expressions /@ DeleteCases[boxes, _String?(StringMatchQ[#, WhitespaceCharacter ...] &)];
expressions[text_String] := If[StringMatchQ[text, WhitespaceCharacter ...], {}, {MakeExpression[text, StandardForm]}];
expressions[boxes_] := {MakeExpression[boxes, StandardForm]};

realQ[x_] := NumericQ[x] && FreeQ[N[x], Complex] && Abs[N[x]] < 10^12;

evaluateNotebook[file_] := Module[{notebook, held, values, value, short},
	notebook = Quiet@Import[file, "NB"];
	If[Head[notebook] =!= Notebook, Return[<|"error" -> "The notebook could not be read."|>]];
	Quiet@ClearAll["Global`*"];
	(* Definitions in earlier lines can be used in later ones. *)
	Block[{$Context = "Global`", $ContextPath = {"Global`", "System`"}},
		held = Join @@ expressions /@ cellBoxes[notebook];
		values = Quiet@DeleteCases[ReleaseHold /@ held, Null]];
	If[held === {}, Return[None]];
	value = If[values === {}, $Failed, Last[values]];
	(* solutions such as {{x -> 1}} or {x -> 1} *)
	value = value /. {{_ -> x_}} | {_ -> x_} | {x_} :> x;
	If[! realQ[value], Return[<|"error" -> "The last expression is not a real number."|>]];
	(* What was typed stays as it is, unless it can be written much shorter. *)
	short = TimeConstrained[Quiet@FullSimplify[value], $simplifyTime, value];
	If[realQ[short] && 2 LeafCount[short] <= LeafCount[value] && Abs[N[short - value, 30]] < 10^-20, value = short];
	<|"text" -> ToString[value, InputForm, CharacterEncoding -> "PrintableASCII", PageWidth -> Infinity], "value" -> N[value]|>];

watch[file_] := Module[{seen = FileHash[file], hash, result, end = AbsoluteTime[] + $longest},
	While[AbsoluteTime[] < end && FileExistsQ[file],
		Pause[$pause];
		hash = Quiet@FileHash[file];
		If[IntegerQ[hash] && hash =!= seen,
			seen = hash;
			result = evaluateNotebook[file];
			If[AssociationQ[result], WriteString[$Output, "RESULT ", ExportString[result, "RawJSON", "Compact" -> True], "\n"]]]]];

With[{arguments = Drop[$CommandLine, First[Flatten[Position[$CommandLine, "-script"]], Length[$CommandLine]]]},
	If[Length[arguments] == 2 && StringEndsQ[First[arguments], "WatchNotebook.wl"], watch[Last[arguments]]]];

End[];
