# Low-memory rule (client/low_mem.gd) and compressed sound effects still loading with a length.
extends SceneTree


func _initialize() -> void:
	var L = load("res://client/low_mem.gd")
	var ok: bool = L.rule(true, 390, 0, "") and not L.rule(true, 810, 8, "") and not L.rule(false, 390, 2, "")
	ok = ok and L.rule(true, 800, 2, "") and L.rule(false, 1000, 8, "1") and not L.rule(true, 390, 2, "0")
	L._phone = 1
	L.configure({})
	ok = ok and L.on()
	L.configure({"quality_auto": false})
	ok = ok and not L.on()  # the switch turns it off, phones included
	L._phone = 0
	L.configure({})
	ok = ok and not L.on()
	L.configure({"low_mem_slow": true})
	ok = ok and L.on()
	var s = load("res://sounds/play/click.wav")
	ok = ok and s is AudioStreamWAV and s.format == AudioStreamWAV.FORMAT_QOA and s.get_length() > 0.01
	print("LOW_MEM_TEST ", "PASS" if ok else "FAIL")
	quit(0 if ok else 1)
